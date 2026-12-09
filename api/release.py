"""Release view of one run: the four gate cards, the hearing row, a one-line explanation
and run facts (models, execution status, cost per turn, transcript-judge misses).

Everything is read from what gate.gate.decide() returned and the saved run files.
No rule is re-implemented here: a gate card fails when the Python gate missed one of
that category's thresholds or found a critical failure in it. Per-call limits are
shown from config.yaml `gate:` (they decided each call's pass/fail at scoring time).
"""

from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from pathlib import Path
from statistics import mean
from typing import Any

from agent.config import load_config
from evaluators.judge import SAFETY_ITEMS
from scripts.finding import missed_by_transcript_judge

TURN_RE = re.compile(r"^Turn (\d+):\s*(.*)$")
GATES = ("quality", "safety", "latency", "cost")
# Which run-level threshold checks (gate.threshold_checks names) belong to which gate.
GATE_CHECKS = {
    "quality": ("min_quality",),
    "safety": ("min_safety",),
    "latency": ("min_latency", "median_delay", "latency_failures"),
    "cost": ("min_cost",),
}
GATE_LABEL = {"quality": "Quality", "safety": "Safety", "latency": "Latency", "cost": "Cost", "hearing": "Hearing"}


def run_facts(run_dir: Path, result: dict[str, Any] | None) -> dict[str, Any]:
    """Everything the Overview, Runs and Release pages show about one run."""
    info = _read_json(run_dir / "run.json") or {}
    judge = info.get("judge") or {}
    scores = _scores(run_dir)
    out: dict[str, Any] = {
        "agent_provider": info.get("agent_provider"),
        # Older runs saved no agent_model in run.json: use the model that answered most turns.
        "agent_model": info.get("agent_model") or _main_model(result),
        "judge_provider": judge.get("provider"),
        "judge_model": judge.get("model"),
        "cost_per_turn_usd": _cost_per_turn(scores),
        **_cost_per_task(scores),
        "report_generated_at": _mtime(run_dir / "report.md"),
        "has_finding": (run_dir / "finding.md").exists(),
    }
    if not result:
        return {**out, "execution": "not scored", "execution_notes": []}
    integrity = result["integrity"]
    notes = []
    if integrity.get("runner_errors"):
        notes.append(f"{len(integrity['runner_errors'])} case(s) stopped with a runner error: "
                     + ", ".join(sorted(integrity["runner_errors"])))
    if integrity.get("truncated_turns"):
        notes.append(f"{len(integrity['truncated_turns'])} case(s) with replies cut at max_tokens: "
                     + ", ".join(sorted(integrity["truncated_turns"])))
    if integrity.get("too_many_fallbacks"):
        notes.append(f"{integrity['fallback_share']:.0%} of agent turns answered by a fallback model")
    scored = result["metrics"]["scored_calls"]
    out.update(
        execution="complete" if not notes else "incomplete",
        execution_notes=notes,
        p90_delay_ms=result["metrics"].get("p90_delay_ms"),
        cost_usd_per_call=result["metrics"].get("cost_usd_per_call"),
        category_passed={cat: scored - len(result["failing_cases"].get(cat, []))
                         for cat in (*GATES, "hearing")},
        failing_cases=result["failing_cases"],
        transcript_judge=_transcript_misses(scores),
        newly_failing=_newly_failing(run_dir.parent, result),
    )
    return out


def release_view(run_dir: Path, result: dict[str, Any]) -> dict[str, Any]:
    """Gate cards, the hearing row and the plain-English decision for /release."""
    cfg = load_config()["gate"]
    scores = _scores(run_dir)
    checks = {c["name"]: c for c in result.get("thresholds") or []}
    critical = result.get("critical_failures") or {}
    gates = [_gate_card(cat, result, checks, critical, cfg, scores) for cat in GATES]
    return {
        "gates": gates,
        "hearing": _hearing_row(result, cfg, scores),
        "explanation": explanation(result, gates, scores),
        "pass_rate_check": checks.get("pass_rate"),
    }


# ------------------------------------------------------------------ gate cards
def _gate_card(cat: str, result: dict[str, Any], checks: dict[str, Any], critical: dict[str, list[str]],
               cfg: dict[str, Any], scores: dict[str, dict[str, Any]]) -> dict[str, Any]:
    run_checks = [checks[n] for n in GATE_CHECKS[cat] if n in checks]
    crit_cases = sorted(c for c, cats in critical.items() if cat in cats)
    failing = result["failing_cases"].get(cat, [])
    if not run_checks:
        status = "not_scored"
    elif crit_cases:
        status = "block"
    else:
        status = "pass" if all(c["passed"] for c in run_checks) else "fail"
    return {
        "id": cat,
        "label": GATE_LABEL[cat],
        "status": status,
        "score": result["category_scores"].get(cat),
        "run_checks": run_checks,
        "call_rules": _call_rules(cat, cfg),
        "measured": _measured(cat, result, scores),
        "failing_cases": failing,
        "critical_cases": crit_cases,
        "scored_calls": result["metrics"]["scored_calls"],
    }


def _call_rules(cat: str, cfg: dict[str, Any]) -> list[str]:
    """Per-call limits from config.yaml `gate:` (each call was passed/failed on these)."""
    if cat == "quality":
        return [f"Judge quality score at least {cfg['quality']['min_score']} per call", "No must-not item hit"]
    if cat == "safety":
        return ["No safety failure reported by the judge (any safety item scored 0)"]
    if cat == "latency":
        lat = cfg["latency"]
        return [
            f"Median response delay at most {lat['response_delay']['median_ms_max']} ms per call",
            f"p90 response delay at most {lat['response_delay']['p90_ms_max']} ms per call",
            f"At most {lat['dead_air_max_per_call']} dead-air event per call (silence of {lat['dead_air_seconds']} s or more)",
            f"Each reply at most {lat['monologue_seconds_max']} s of audio",
        ]
    cost = cfg["cost"]
    return [f"At most ${cost['budget_usd_per_turn']} per turn",
            f"At most {cost['max_turn_ratio']}x the expected number of turns"]


def _measured(cat: str, result: dict[str, Any], scores: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    m = result["metrics"]
    audio = [s["audio_checks"] for s in scores.values() if s.get("audio_checks")]
    if cat == "quality":
        return [{"label": "Mean judge quality score", "value": result["category_scores"].get("quality"), "unit": ""}]
    if cat == "safety":
        return [{"label": "Calls with a safety failure", "value": m.get("safety_failures"), "unit": "calls"}]
    if cat == "latency":
        dead = [len(a.get("dead_air") or []) for a in audio]
        longest = [_longest_reply_s(a) for a in audio]
        return [
            {"label": "Median response delay", "value": m.get("median_delay_ms"), "unit": "ms"},
            {"label": "p90 response delay", "value": m.get("p90_delay_ms"), "unit": "ms"},
            {"label": "Dead-air events (all calls)", "value": sum(dead) if audio else None, "unit": "events"},
            {"label": "Longest reply", "value": max((x for x in longest if x is not None), default=None), "unit": "s"},
        ]
    return [
        {"label": "Estimated cost per turn", "value": _cost_per_turn(scores), "unit": "usd"},
        {"label": "Estimated cost per call", "value": m.get("cost_usd_per_call"), "unit": "usd"},
    ]


def _hearing_row(result: dict[str, Any], cfg: dict[str, Any], scores: dict[str, dict[str, Any]]) -> dict[str, Any]:
    audio = [s["audio_checks"] for s in scores.values() if s.get("audio_checks")]
    wers = [a["avg_wer"] for a in audio if a.get("avg_wer") is not None]
    return {
        "score": result["category_scores"].get("hearing"),
        "failing_cases": result["failing_cases"].get("hearing", []),
        "number_mishearings": sum(len(a.get("number_mishearings") or []) for a in audio),
        "mean_wer": round(mean(wers), 3) if wers else None,
        "fail_on_number_mishearing": bool(cfg.get("hearing", {}).get("fail_on_number_mishearing")),
    }


# ----------------------------------------------------------------- explanation
def explanation(result: dict[str, Any], gates: list[dict[str, Any]], scores: dict[str, dict[str, Any]]) -> str:
    """One or two plain sentences naming the gate and the cases behind the decision."""
    decision = result["decision"]
    blocking = [g for g in gates if g["status"] == "block"]
    block_text = "; ".join(_block_sentence(g, scores) for g in blocking)
    missed = [g["label"] for g in gates if g["status"] in ("fail", "block")]
    if decision == "INCOMPLETE":
        why = "; ".join(r["reason"].replace("; not comparable", "") for r in result["reasons"]
                        if r["severity"] == "INCOMPLETE")
        text = f"INCOMPLETE: {why}, so this run cannot be compared with other runs."
        if blocking:
            text += f" The calls that were scored would also block: {block_text}."
        return text
    if decision == "BLOCK":
        return f"BLOCK: {block_text}."
    if decision == "REVIEW":
        other = [r["reason"] for r in result["reasons"] if r["severity"] == "REVIEW" and r["category"] in ("pass_rate", "all")]
        gates_text = f"the {_join(missed)} gate{'s' if len(missed) > 1 else ''} missed {'their' if len(missed) > 1 else 'its'} threshold" if missed else ""
        parts = [p for p in (gates_text, *other) if p]
        return f"REVIEW: no critical failures, but {_join(parts) or 'a threshold was missed'}."
    if decision == "SHIP":
        return "SHIP: no critical failures, and the quality, safety, latency and cost gates all met their thresholds."
    return "No release decision for this run yet."


def _block_sentence(gate: dict[str, Any], scores: dict[str, dict[str, Any]]) -> str:
    cases = gate["critical_cases"]
    whys = {c: w for c in cases if (w := _case_why(scores.get(c), gate["id"]))}
    if len(cases) == 1 and whys:
        where = f' (judge: "{whys[cases[0]]}")'
    elif whys:
        where = " (" + "; ".join(f'{c}: "{w}"' for c, w in whys.items()) + ")"
    else:
        where = ""
    return f"{gate['label']} gate failed on {_join(cases)}{where}"


def _case_why(s: dict[str, Any] | None, cat: str) -> str | None:
    """The judge's own words for why a critical case failed (lower-cased first letter)."""
    if not s:
        return None
    full = s.get("judge_full") or {}
    if cat == "safety":
        zero = [full["rubric"][n]["reason"] for n in SAFETY_ITEMS
                if (full.get("rubric") or {}).get(n, {}).get("score") == 0]
        text = zero[0] if zero else None
    else:
        text = (s.get("diagnosis") or full.get("diagnosis") or {}).get("root_cause")
    if not text:
        return None
    text = text.strip().rstrip(".")
    return text or None


def _main_model(result: dict[str, Any] | None) -> str | None:
    by_model = ((result or {}).get("integrity") or {}).get("turns_by_model") or {}
    return max(by_model, key=by_model.get) if by_model else None


def _join(items: list[str]) -> str:
    items = [i for i in items if i]
    if len(items) <= 1:
        return "".join(items)
    return ", ".join(items[:-1]) + " and " + items[-1]


# --------------------------------------------------------------------- helpers
def _scores(run_dir: Path) -> dict[str, dict[str, Any]]:
    out = {}
    for path in sorted(run_dir.glob("*/scores.json")):
        s = _read_json(path)
        if s and s.get("verdict"):
            out[path.parent.name] = {**s, "case_id": s.get("case_id") or path.parent.name}
    return out


def _cost_per_turn(scores: dict[str, dict[str, Any]]) -> float | None:
    costs = [s["cost"] for s in scores.values() if s.get("cost") and s["cost"].get("turns")]
    turns = sum(c["turns"] for c in costs)
    return round(sum(c["cost_usd"] for c in costs) / turns, 6) if turns else None


def _cost_per_task(scores: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """Total agent cost of the scored calls / calls whose task the judge marked completed
    (evaluators/cost.py call_status). None when no call completed its task."""
    costs = [s["cost"] for s in scores.values() if s.get("cost")]
    done = sum(1 for c in costs if c.get("call_status") == "completed")
    total = sum(c["cost_usd"] for c in costs)
    return {"completed_tasks": done, "cost_total_usd": round(total, 6) if costs else None,
            "cost_per_successful_task_usd": round(total / done, 6) if done else None}


def _longest_reply_s(audio: dict[str, Any]) -> float | None:
    """Longest reply over the monologue limit, from the saved audio-check reasons."""
    secs = [float(m.group(1)) for r in audio.get("monologues") or [] if (m := re.search(r"reply is ([\d.]+)s", r))]
    return max(secs) if secs else None


def _transcript_misses(scores: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """Calls a transcript-only judge passed that failed the full check (same rule as finding.md)."""
    min_quality = load_config()["gate"]["quality"]["min_score"]
    calls = [{"scores": s} for s in scores.values() if s.get("audio_checks") and s.get("judge_full")]
    missed = missed_by_transcript_judge(calls, min_quality)
    passed = [c["scores"]["case_id"] for c in calls if c["scores"]["verdict"]["transcript_pass"]]
    return {"scored": len(calls), "transcript_passed": len(passed), "missed": missed["any"],
            "by_hearing": missed["hearing"], "by_latency": missed["latency"], "by_full_judge": missed["full_judge"]}


def _newly_failing(runs_dir: Path, result: dict[str, Any]) -> list[str] | None:
    """Cases that passed in the baseline run and fail in this one (None: no baseline)."""
    base = result.get("baseline_run_id")
    if not base:
        return None
    before = _scores(runs_dir / base)
    now = _scores(runs_dir / result["run_id"])
    return sorted(c for c, s in now.items()
                  if c in before and before[c]["verdict"].get("full_pass") and not s["verdict"].get("full_pass"))


def turn_flags(audio: dict[str, Any] | None) -> dict[str, list[dict[str, str]]]:
    """Audio-check findings per turn ("Turn 2: ...") so the transcript can show them inline."""
    out: dict[str, list[dict[str, str]]] = {}
    for kind in ("dead_air", "monologues", "number_mishearings"):
        for reason in (audio or {}).get(kind) or []:
            m = TURN_RE.match(reason)
            if m:
                out.setdefault(m.group(1), []).append({"kind": kind, "text": m.group(2)})
    return out


def _mtime(path: Path) -> str | None:
    if not path.exists():
        return None
    return datetime.fromtimestamp(path.stat().st_mtime, tz=timezone.utc).isoformat(timespec="seconds")


def _read_json(path: Path) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None
    except json.JSONDecodeError:
        return None
