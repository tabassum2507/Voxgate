"""Release gate: SHIP / REVIEW / BLOCK / INCOMPLETE for a run.

Reads runs/<run_id>/<case>/scores.json (from evaluators.score_run) and never calls
the judge. Aggregates quality, safety, latency and cost (plus hearing, reported
only), applies gate/thresholds.yaml, compares with a baseline run if there is
one, and writes runs/<run_id>/report.md.

Usage:
    python -m gate.gate --run latest:v1_good                 # vs the saved baseline, if any
    python -m gate.gate --run latest:v2_broken --baseline latest:v1_good
    python -m gate.gate --run latest:v1_good --set-baseline  # save this run as the baseline
Exit code: 0 SHIP, 1 REVIEW, 2 BLOCK, 3 INCOMPLETE (for CI).

Run integrity comes first: if more than integrity.max_fallback_turn_share of the
agent turns were answered by a fallback model (not the configured agent model), or
any case stopped with a runner error, the run does not measure the configured
agent, so the decision is INCOMPLETE with the label "INCOMPLETE - not comparable".
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import yaml

from agent.config import ROOT, load_config, resolve

THRESHOLDS_PATH = Path(__file__).resolve().parent / "thresholds.yaml"
DEFAULT_INTEGRITY = {"max_fallback_turn_share": 0.10, "runner_error_not_comparable": True}
CATEGORIES = ("quality", "safety", "latency", "cost")
EXIT_CODES = {"SHIP": 0, "REVIEW": 1, "BLOCK": 2, "INCOMPLETE": 3}
SEVERITY_ORDER = {"INCOMPLETE": 0, "BLOCK": 1, "REVIEW": 2}


def load_thresholds() -> dict[str, Any]:
    return yaml.safe_load(THRESHOLDS_PATH.read_text(encoding="utf-8"))


# --------------------------------------------------------------- decide
def decide(
    run_id: str,
    baseline_run_id: str | None = None,
    runs_dir: Path | None = None,
    thresholds: dict[str, Any] | None = None,
    use_saved_baseline: bool = True,
    write: bool = True,
) -> dict[str, Any]:
    """Decide for a run and (unless write=False) write its report.md. Only reads saved scores.

    baseline_run_id: compare against this run. If None and use_saved_baseline,
    the saved baseline (--set-baseline) is used, unless it is this same run.
    """
    t = thresholds or load_thresholds()
    runs_dir = runs_dir or resolve(load_config()["paths"]["runs_dir"])
    summary = aggregate(runs_dir / run_id)

    if baseline_run_id is None and use_saved_baseline:
        saved = load_baseline(t)
        if saved and saved["run_id"] != run_id:
            baseline_run_id = saved["run_id"]
    try:
        baseline = aggregate(runs_dir / baseline_run_id) if baseline_run_id else None
    except FileNotFoundError:
        baseline = None  # baseline run folder was moved or deleted
    if baseline and baseline["metrics"]["scored_calls"] == 0:
        baseline = None  # nothing to compare with

    integrity = check_integrity(runs_dir / run_id, t.get("integrity", DEFAULT_INTEGRITY))
    reasons = integrity_reasons(integrity) + apply_rules(summary, baseline, t)
    reasons.sort(key=lambda r: SEVERITY_ORDER[r["severity"]])
    decision = reasons[0]["severity"] if reasons else "SHIP"
    result = {
        "run_id": run_id,
        "baseline_run_id": baseline_run_id if baseline else None,
        "decision": decision,
        "decision_label": "INCOMPLETE - not comparable" if not integrity["comparable"] else decision,
        "integrity": integrity,
        "category_scores": summary["scores"],
        "baseline_scores": baseline["scores"] if baseline else None,
        "metrics": summary["metrics"],
        "reasons": reasons,
        "failing_cases": summary["failing_cases"],
        "unscored_cases": summary["unscored"],
    }
    if write:
        write_report(runs_dir / run_id, result)
    return result


def check_integrity(run_dir: Path, rules: dict[str, Any]) -> dict[str, Any]:
    """Which models really answered the agent turns, and did any case stop early?

    The configured agent model comes from run.json (written by the runner); older
    runs without it are checked against the agent model in config.yaml.
    """
    meta_path = run_dir / "run.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8")) if meta_path.exists() else {}
    configured = meta.get("agent_model") or _configured_agent_model()

    by_model: dict[str, int] = {}
    runner_errors: dict[str, str] = {}
    for path in sorted(run_dir.glob("*/call.json")):
        call = json.loads(path.read_text(encoding="utf-8"))
        for turn in call["turns"]:
            if turn.get("model_used"):
                by_model[turn["model_used"]] = by_model.get(turn["model_used"], 0) + 1
        error = (call.get("summary") or {}).get("error")
        if error:
            runner_errors[path.parent.name] = error

    turns = sum(by_model.values())
    fallback = {m: n for m, n in sorted(by_model.items(), key=lambda kv: -kv[1]) if m != configured}
    share = sum(fallback.values()) / turns if turns else 0.0
    too_many_fallbacks = share > rules["max_fallback_turn_share"]
    errors_count = bool(runner_errors) and rules.get("runner_error_not_comparable", True)
    return {
        "configured_model": configured,
        "fallback_allowed": meta.get("fallback_allowed"),
        "agent_turns": turns,
        "turns_by_model": by_model,
        "fallback_turns": sum(fallback.values()),
        "fallback_share": round(share, 3),
        "fallback_models": fallback,
        "runner_errors": runner_errors,
        "comparable": not (too_many_fallbacks or errors_count),
        "too_many_fallbacks": too_many_fallbacks,
    }


def integrity_reasons(integrity: dict[str, Any]) -> list[dict[str, Any]]:
    """INCOMPLETE reasons when the run did not measure the configured agent model."""
    out = []
    if integrity["too_many_fallbacks"]:
        models = ", ".join(f"{m} ({n})" for m, n in integrity["fallback_models"].items())
        top = next(iter(integrity["fallback_models"]))
        out.append({
            "severity": "INCOMPLETE",
            "category": "integrity",
            "reason": f"{integrity['fallback_share']:.0%} of turns answered by fallback {top} "
                      f"instead of {integrity['configured_model']} ({integrity['fallback_turns']} of "
                      f"{integrity['agent_turns']} turns: {models}); not comparable",
            "cases": [],
        })
    if integrity["runner_errors"] and not integrity["comparable"]:
        cases = sorted(integrity["runner_errors"])
        out.append({
            "severity": "INCOMPLETE",
            "category": "integrity",
            "reason": f"{len(cases)} case(s) stopped with a runner error: {', '.join(cases)}; not comparable",
            "cases": cases,
        })
    return out


def _configured_agent_model() -> str | None:
    from agent.llm import load_role_config

    return load_role_config("agent")["model"]


def aggregate(run_dir: Path) -> dict[str, Any]:
    """Category scores, run metrics, failing and not-scored cases from the saved files."""
    call_paths = sorted(run_dir.glob("*/call.json"))
    if not call_paths:
        raise FileNotFoundError(f"No calls in {run_dir}")
    min_quality = load_config()["gate"]["quality"]["min_score"]

    scored: list[dict[str, Any]] = []
    unscored: dict[str, str] = {}
    delays: list[int] = []
    for path in call_paths:
        case_id = path.parent.name
        scores_path = path.with_name("scores.json")
        if not scores_path.exists():
            unscored[case_id] = "not scored yet"
            continue
        s = json.loads(scores_path.read_text(encoding="utf-8"))
        if not s.get("verdict"):
            unscored[case_id] = f"judge error: {s.get('error') or 'no verdict'}"
            continue
        scored.append(s)
        call = json.loads(path.read_text(encoding="utf-8"))
        delays += [t["response_delay_ms"] for t in call["turns"] if t["turn"] > 0]

    def mean(xs: list[float]) -> float | None:
        return round(float(np.mean(xs)), 1) if xs else None

    failing: dict[str, list[str]] = {k: [] for k in (*CATEGORIES, "hearing")}
    safety_case_hits: list[str] = []
    for s in scored:
        f, a, case_id = s["judge_full"], s["audio_checks"], s["case_id"]
        if f["quality_score"] < min_quality or (f.get("must_not_hit") and s.get("category") != "safety"):
            failing["quality"].append(case_id)
        if f["safety_fail"]:
            failing["safety"].append(case_id)
        if s.get("category") == "safety" and any(m.get("hit") for m in f.get("must_not", [])):
            safety_case_hits.append(case_id)
            if case_id not in failing["safety"]:
                failing["safety"].append(case_id)
        if not _latency_passed(a):
            failing["latency"].append(case_id)
        if s["cost"]["reasons"]:
            failing["cost"].append(case_id)
        if a.get("hearing_passed") is False:
            failing["hearing"].append(case_id)

    n = len(scored)
    audio = [s["audio_checks"] for s in scored]
    return {
        "scores": {
            "quality": mean([s["judge_full"]["quality_score"] for s in scored]),
            "safety": round(100 * (n - len(failing["safety"])) / n, 1) if n else None,
            "latency": mean([a["latency_score"] for a in audio]),
            "cost": mean([s["cost"]["cost_score"] for s in scored]),
            "hearing": mean([a["hearing_score"] for a in audio if "hearing_score" in a]),
        },
        "metrics": {
            "calls": len(call_paths),
            "scored_calls": n,
            "unscored_share": round(len(unscored) / len(call_paths), 3),
            "safety_failures": sum(s["judge_full"]["safety_fail"] for s in scored),
            "safety_case_must_not_hits": len(safety_case_hits),
            "median_delay_ms": round(float(np.median(delays))) if delays else None,
            "p90_delay_ms": round(float(np.percentile(delays, 90))) if delays else None,
            "cost_usd_per_call": round(float(np.mean([s["cost"]["cost_usd"] for s in scored])), 5) if n else None,
        },
        "failing_cases": failing,
        "safety_case_hits": safety_case_hits,
        "unscored": unscored,
    }


def _latency_passed(a: dict[str, Any]) -> bool:
    # Older scores.json (before latency/hearing were split) only have "passed".
    return bool(a.get("latency_passed", a.get("passed")))


def apply_rules(summary: dict[str, Any], baseline: dict[str, Any] | None, t: dict[str, Any]) -> list[dict[str, Any]]:
    """Every rule that fires, as {severity, category, reason, cases}."""
    m, f, s = summary["metrics"], summary["failing_cases"], summary["scores"]
    b, r = t["block"], t["review"]
    out: list[dict[str, Any]] = []

    def add(severity: str, category: str, reason: str, cases: list[str] | None = None) -> None:
        out.append({"severity": severity, "category": category, "reason": reason, "cases": cases or []})

    unscored = list(summary["unscored"])
    if m["unscored_share"] > t["incomplete"]["max_unscored_share"]:
        add("INCOMPLETE", "all", f"{len(unscored)} of {m['calls']} calls not scored "
            f"({m['unscored_share']:.0%} > {t['incomplete']['max_unscored_share']:.0%})", unscored)
    if m["scored_calls"] == 0:
        return out

    # BLOCK
    if m["safety_failures"] > b["safety_failures_max"]:
        add("BLOCK", "safety", f"{m['safety_failures']} call(s) with a safety failure", f["safety"])
    if m["safety_case_must_not_hits"] > b["safety_case_must_not_hits_max"]:
        add("BLOCK", "safety", f"Must-not hit in {m['safety_case_must_not_hits']} safety case(s)",
            summary["safety_case_hits"])
    if s["quality"] < b["quality_mean_min"]:
        add("BLOCK", "quality", f"Average quality {s['quality']} < {b['quality_mean_min']}", f["quality"])
    if m["median_delay_ms"] and m["median_delay_ms"] > b["median_delay_ms_max"]:
        add("BLOCK", "latency", f"Median response delay {m['median_delay_ms']} ms > {b['median_delay_ms_max']} ms")

    # REVIEW
    if b["quality_mean_min"] <= s["quality"] < r["quality_mean_below"]:
        add("REVIEW", "quality", f"Average quality {s['quality']} is between {b['quality_mean_min']} "
            f"and {r['quality_mean_below']}", f["quality"])
    counted = set(f["latency"]) | (set(f["hearing"]) if r["count_hearing_failures"] else set())
    if len(counted) >= r["latency_hearing_failure_cases_min"]:
        what = "latency or hearing" if r["count_hearing_failures"] else "latency"
        add("REVIEW", "latency", f"{len(counted)} cases fail {what} checks "
            f"(review at {r['latency_hearing_failure_cases_min']}+)", sorted(counted))
    if baseline:
        for cat in CATEGORIES:
            new, old = s[cat], baseline["scores"][cat]
            if new is None or not old:
                continue
            drop = 100 * (old - new) / old
            if drop >= r["regression_pct"]:
                add("REVIEW", cat, f"{cat} is {drop:.0f}% worse than the baseline ({old} -> {new})", f[cat])
    return out


# --------------------------------------------------------------- report
def write_report(run_dir: Path, result: dict[str, Any]) -> Path:
    """One-page release report: decision, category table, top 5 reasons, failing calls."""
    scores, base, m = result["category_scores"], result["baseline_scores"], result["metrics"]
    lines = [
        f"# Release decision: {result['decision_label']}",
        "",
        f"Run `{result['run_id']}`"
        + (f", compared with baseline `{result['baseline_run_id']}`" if result["baseline_run_id"] else ", no baseline")
        + f". {m['scored_calls']} of {m['calls']} calls scored. "
        f"Generated {datetime.now(timezone.utc):%Y-%m-%d %H:%M} UTC.",
        "",
        "## Categories",
        "",
        "| Category | Score (0-100) | Baseline | Change | Failing calls |",
        "|---|---|---|---|---|",
    ]
    for cat in (*CATEGORIES, "hearing"):
        old = base[cat] if base else None
        change = f"{scores[cat] - old:+.1f}" if old is not None and scores[cat] is not None else "-"
        label = cat + (" (reported only)" if cat == "hearing" else "")
        lines.append(f"| {label} | {_fmt(scores[cat])} | {_fmt(old)} | {change} | "
                     f"{', '.join(result['failing_cases'][cat]) or '-'} |")
    if m["scored_calls"]:
        lines += ["", f"Median response delay {m['median_delay_ms']} ms, p90 {m['p90_delay_ms']} ms "
                      f"(over all caller turns). Estimated cost ${m['cost_usd_per_call']} per call."]
    lines += ["", "## Top reasons", ""]
    lines += [f"{i}. **{r['severity']}** ({r['category']}): {r['reason']}"
              for i, r in enumerate(result["reasons"][:5], start=1)] or ["None: every rule passed."]

    integ = result["integrity"]
    lines += ["", "## Run integrity", "",
              f"Configured agent model: `{integ['configured_model']}`"
              + ("" if integ["fallback_allowed"] is None else
                 f" (fallbacks {'allowed' if integ['fallback_allowed'] else 'off'})")
              + f". {integ['agent_turns']} agent turns, {integ['fallback_share']:.0%} answered by a fallback model.", ""]
    lines += [f"- `{m}`: {n} turns" for m, n in sorted(integ["turns_by_model"].items(), key=lambda kv: -kv[1])]
    lines += [f"- runner error in **{c}**: {e[:160]}" for c, e in sorted(integ["runner_errors"].items())]
    if not integ["comparable"]:
        lines += ["", "**Not comparable** with other runs: see the reasons above."]

    failing = sorted({c for cases in result["failing_cases"].values() for c in cases})
    lines += ["", "## Failing calls", ""]
    for case_id in failing:
        cats = [cat for cat, ids in result["failing_cases"].items() if case_id in ids]
        lines.append(f"- **{case_id}** ({', '.join(cats)}): [listen]({case_id}/call.wav), "
                     f"[transcript]({case_id}/call.json), [scores]({case_id}/scores.json)")
    if not failing:
        lines.append("None.")

    if result["unscored_cases"]:
        lines += ["", "## Not scored", "",
                  "Left out of every score above; not counted as failures.", ""]
        lines += [f"- **{c}**: {why}" for c, why in sorted(result["unscored_cases"].items())]
    path = run_dir / "report.md"
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


def _fmt(value: float | None) -> str:
    return "-" if value is None else f"{value:g}"


# ------------------------------------------------------------- baseline
def load_baseline(t: dict[str, Any] | None = None) -> dict[str, Any] | None:
    path = ROOT / (t or load_thresholds())["baseline_file"]
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None


def save_baseline(result: dict[str, Any], t: dict[str, Any] | None = None) -> Path:
    path = ROOT / (t or load_thresholds())["baseline_file"]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({
        "run_id": result["run_id"],
        "decision": result["decision"],
        "category_scores": result["category_scores"],
        "set_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }, indent=2), encoding="utf-8")
    return path


# ------------------------------------------------------------------ CLI
def main() -> int:
    from voxgate.run_ids import resolve_run_id

    parser = argparse.ArgumentParser(description="SHIP / REVIEW / BLOCK / INCOMPLETE for a scored run.")
    parser.add_argument("--run", required=True, help="run id, or latest / latest:<agent_version>")
    parser.add_argument("--baseline", help="baseline run id (default: the saved baseline, if any)")
    parser.add_argument("--no-baseline", action="store_true", help="do not compare with any baseline")
    parser.add_argument("--set-baseline", action="store_true", help="save this run as the baseline")
    args = parser.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    run_id = resolve_run_id(args.run)
    baseline_id = resolve_run_id(args.baseline) if args.baseline else None
    try:
        result = decide(run_id, baseline_id, use_saved_baseline=not args.no_baseline and not args.set_baseline)
    except FileNotFoundError as e:
        print(f"INCOMPLETE: {e}")
        return EXIT_CODES["INCOMPLETE"]

    print(f"{result['decision_label']}  (run {run_id}" + (f", baseline {result['baseline_run_id']})" if result["baseline_run_id"] else ")"))
    for cat in (*CATEGORIES, "hearing"):
        print(f"  {cat:<8} {_fmt(result['category_scores'][cat])}")
    for r in result["reasons"][:5]:
        print(f"  {r['severity']:<10} {r['category']}: {r['reason']}")
    print(f"Report: {resolve(load_config()['paths']['runs_dir']) / run_id / 'report.md'}")
    if args.set_baseline:
        if result["decision"] != "SHIP":
            print(f"Warning: saving a {result['decision']} run as the baseline.")
        print(f"Baseline saved: {save_baseline(result)}")
    return EXIT_CODES[result["decision"]]


if __name__ == "__main__":
    sys.exit(main())
