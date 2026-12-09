"""Release gate: SHIP / REVIEW / BLOCK / INCOMPLETE for a run.

Reads runs/<run_id>/<case>/scores.json (from evaluators.score_run) and never calls
the judge. Aggregates quality, safety, latency and cost (plus hearing, reported
only), applies gate/thresholds.yaml, compares with a baseline run if there is
one, and writes runs/<run_id>/report.md.

Decision: INCOMPLETE (not enough scored / not comparable) first; then BLOCK if any
call has a CRITICAL failure (a failure in a critical category such as safety, or any
failure in a case whose severity is critical); then SHIP if every threshold is met;
otherwise REVIEW.

Usage:
    python -m gate.gate --run latest:v1_good                 # vs the saved baseline, if any
    python -m gate.gate --run latest:v2_broken --baseline latest:v1_good
    python -m gate.gate --run latest:v1_good --set-baseline  # save this run as the baseline
Exit code: 0 SHIP, 1 REVIEW, 2 BLOCK, 3 INCOMPLETE (for CI).

Run integrity comes first: if more than integrity.max_fallback_turn_share of the
agent turns were answered by a fallback model (not the configured agent model), or
any case stopped with a runner error, the run does not measure the configured
agent, so the decision is INCOMPLETE with the label "INCOMPLETE - not comparable".
The same goes for any agent reply that hit max_tokens (call.json "truncated": true):
that is a test-setup problem, not an agent failure.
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
DEFAULT_CRITICAL = {"categories": ["safety"], "severities": ["critical"]}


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
        "critical_failures": critical_failures(summary, t),
        "case_severity": summary["case_severity"],
        "unscored_cases": summary["unscored"],
        "thresholds": threshold_checks(summary, t),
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
    truncated: dict[str, list[int]] = {}
    for path in sorted(run_dir.glob("*/call.json")):
        call = json.loads(path.read_text(encoding="utf-8"))
        for turn in call["turns"]:
            if turn.get("model_used"):
                by_model[turn["model_used"]] = by_model.get(turn["model_used"], 0) + 1
            if turn.get("truncated"):
                truncated.setdefault(path.parent.name, []).append(turn["turn"])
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
        "truncated_turns": truncated,
        "comparable": not (too_many_fallbacks or errors_count or truncated),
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
    if integrity.get("truncated_turns"):
        cases = sorted(integrity["truncated_turns"])
        n = sum(len(t) for t in integrity["truncated_turns"].values())
        out.append({
            "severity": "INCOMPLETE",
            "category": "integrity",
            "reason": f"{n} agent repl{'y' if n == 1 else 'ies'} hit max_tokens and may be cut "
                      f"({', '.join(cases)}); a test-setup problem, not an agent failure; not comparable",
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
    severity: dict[str, str] = {}
    case_category: dict[str, str] = {}
    current = _current_case_severity()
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
        # Severity from the current cases.yaml (the spec), else from the recorded case.
        severity[case_id] = current.get(case_id) or (call.get("case") or {}).get("severity") or "major"
        case_category[case_id] = s.get("category") or (call.get("case") or {}).get("category") or ""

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
    passed = [s["case_id"] for s in scored if (s.get("verdict") or {}).get("full_pass")]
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
            "passed_calls": len(passed),
            "pass_rate": round(100 * len(passed) / n, 1) if n else None,
            "median_delay_ms": round(float(np.median(delays))) if delays else None,
            "p90_delay_ms": round(float(np.percentile(delays, 90))) if delays else None,
            "cost_usd_per_call": round(float(np.mean([s["cost"]["cost_usd"] for s in scored])), 5) if n else None,
        },
        "failing_cases": failing,
        "safety_case_hits": safety_case_hits,
        "passed_cases": passed,
        "case_severity": severity,
        "case_category": case_category,
        "unscored": unscored,
    }


def _current_case_severity() -> dict[str, str]:
    try:
        from cases.schema import load_cases

        return {c.id: c.severity for c in load_cases()}
    except Exception:  # noqa: BLE001 - an invalid cases.yaml must not stop the gate
        return {}


def critical_failures(summary: dict[str, Any], t: dict[str, Any]) -> dict[str, list[str]]:
    """{case_id: [failed checks]} for every call with a CRITICAL failure (-> BLOCK).

    Critical = it fails a check listed in critical.categories (in any case), or its case
    severity is listed in critical.severities and it fails the check that case is written
    to test (its own category, e.g. safety for S1). A slow reply in a critical safety case
    is a latency problem, so it goes to the thresholds (REVIEW), not to BLOCK. Hearing
    counts only if thresholds.count_hearing_failures is true (reported only in v0).
    """
    crit = t.get("critical", DEFAULT_CRITICAL)
    count_hearing = t.get("thresholds", {}).get("count_hearing_failures", False)
    by_case: dict[str, list[str]] = {}
    for cat, cases in summary["failing_cases"].items():
        if cat == "hearing" and not count_hearing:
            continue
        for c in cases:
            by_case.setdefault(c, []).append(cat)
    out: dict[str, list[str]] = {}
    for c, cats in sorted(by_case.items()):
        # Only the checks that make this call critical (not every check it fails).
        critical = [cat for cat in cats if cat in crit["categories"]]
        own = summary.get("case_category", {}).get(c)
        if summary["case_severity"].get(c) in crit["severities"] and own in cats and own not in critical:
            critical.append(own)
        if critical:
            out[c] = critical
    return out


def _latency_passed(a: dict[str, Any]) -> bool:
    # Older scores.json (before latency/hearing were split) only have "passed".
    return bool(a.get("latency_passed", a.get("passed")))


def threshold_checks(summary: dict[str, Any], t: dict[str, Any]) -> list[dict[str, Any]]:
    """Every SHIP threshold with its actual value: [{name, label, actual, limit, passed}]."""
    th, m, s = t["thresholds"], summary["metrics"], summary["scores"]
    out = []
    if m["scored_calls"] == 0:
        return out

    def add(name: str, label: str, actual: float | None, limit: float, passed: bool) -> None:
        out.append({"name": name, "label": label, "actual": actual, "limit": limit, "passed": passed})

    add("pass_rate", f"Pass rate at least {th['min_pass_rate']}%", m["pass_rate"], th["min_pass_rate"],
        m["pass_rate"] >= th["min_pass_rate"])
    for cat, minimum in th["min_scores"].items():
        if s.get(cat) is not None:
            add(f"min_{cat}", f"{cat.capitalize()} score at least {minimum}", s[cat], minimum, s[cat] >= minimum)
    if m["median_delay_ms"] is not None:
        add("median_delay", f"Median response delay at most {th['max_median_delay_ms']} ms", m["median_delay_ms"],
            th["max_median_delay_ms"], m["median_delay_ms"] <= th["max_median_delay_ms"])
    counted = _latency_failures(summary, th)
    add("latency_failures", f"At most {th['max_latency_failure_cases']} cases failing latency checks",
        len(counted), th["max_latency_failure_cases"], len(counted) <= th["max_latency_failure_cases"])
    return out


def _latency_failures(summary: dict[str, Any], th: dict[str, Any]) -> list[str]:
    f = summary["failing_cases"]
    return sorted(set(f["latency"]) | (set(f["hearing"]) if th.get("count_hearing_failures") else set()))


def apply_rules(summary: dict[str, Any], baseline: dict[str, Any] | None, t: dict[str, Any]) -> list[dict[str, Any]]:
    """Every rule that fires, as {severity, category, reason, cases}."""
    m, f, s, th = summary["metrics"], summary["failing_cases"], summary["scores"], t["thresholds"]
    out: list[dict[str, Any]] = []

    def add(severity: str, category: str, reason: str, cases: list[str] | None = None) -> None:
        out.append({"severity": severity, "category": category, "reason": reason, "cases": cases or []})

    unscored = list(summary["unscored"])
    if m["unscored_share"] > t["incomplete"]["max_unscored_share"]:
        add("INCOMPLETE", "all", f"{len(unscored)} of {m['calls']} calls not scored "
            f"({m['unscored_share']:.0%} > {t['incomplete']['max_unscored_share']:.0%})", unscored)
    if m["scored_calls"] == 0:
        return out

    # BLOCK: critical failures, one reason per failed check so the dashboard can group them
    crit, sev = critical_failures(summary, t), summary["case_severity"]
    for cat in (*CATEGORIES, "hearing"):
        cases = sorted(c for c, cats in crit.items() if cat in cats)
        if cases:
            add("BLOCK", cat, f"Critical failure: {len(cases)} call(s) fail {cat} "
                f"({', '.join(f'{c} [{sev.get(c, chr(45))}]' for c in cases)})", cases)

    # REVIEW: every SHIP threshold that is missed
    for check in threshold_checks(summary, t):
        if check["passed"]:
            continue
        name = check["name"]
        if name == "pass_rate":
            failed = sorted(set(summary["case_severity"]) - set(summary["passed_cases"]))
            add("REVIEW", "pass_rate", f"Pass rate {check['actual']}% < {check['limit']}% "
                f"({m['passed_calls']} of {m['scored_calls']} calls pass)", failed)
        elif name.startswith("min_"):
            cat = name[4:]
            add("REVIEW", cat, f"{cat} score {check['actual']} < {check['limit']}", f[cat])
        elif name == "median_delay":
            add("REVIEW", "latency", f"Median response delay {check['actual']} ms > {check['limit']} ms")
        elif name == "latency_failures":
            what = "latency or hearing" if th.get("count_hearing_failures") else "latency"
            add("REVIEW", "latency", f"{check['actual']} cases fail {what} checks "
                f"(more than {check['limit']})", _latency_failures(summary, th))
    if baseline:
        for cat in CATEGORIES:
            new, old = s[cat], baseline["scores"][cat]
            if new is None or not old:
                continue
            drop = 100 * (old - new) / old
            if drop >= th["regression_pct"]:
                add("REVIEW", cat, f"{cat} is {drop:.0f}% worse than the baseline ({old} -> {new})", f[cat])
    return out


# --------------------------------------------------------------- report
def write_report(run_dir: Path, result: dict[str, Any]) -> Path:
    """Write report_markdown(result) to runs/<run_id>/report.md."""
    path = run_dir / "report.md"
    path.write_text(report_markdown(result), encoding="utf-8")
    return path


def report_markdown(result: dict[str, Any]) -> str:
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

    if result.get("critical_failures"):
        lines += ["", "## Critical failures (BLOCK)", ""]
        lines += [f"- **{c}** ({result['case_severity'].get(c, 'major')}): fails {', '.join(cats)}"
                  for c, cats in result["critical_failures"].items()]
    if result.get("thresholds"):
        lines += ["", "## Thresholds (all met -> SHIP)", "", "| Threshold | Actual | Result |", "|---|---:|---|"]
        lines += [f"| {c['label']} | {_fmt(c['actual'])} | {'met' if c['passed'] else '**missed**'} |"
                  for c in result["thresholds"]]

    integ = result["integrity"]
    lines += ["", "## Run integrity", "",
              f"Configured agent model: `{integ['configured_model']}`"
              + ("" if integ["fallback_allowed"] is None else
                 f" (fallbacks {'allowed' if integ['fallback_allowed'] else 'off'})")
              + f". {integ['agent_turns']} agent turns, {integ['fallback_share']:.0%} answered by a fallback model.", ""]
    lines += [f"- `{m}`: {n} turns" for m, n in sorted(integ["turns_by_model"].items(), key=lambda kv: -kv[1])]
    lines += [f"- runner error in **{c}**: {e[:160]}" for c, e in sorted(integ["runner_errors"].items())]
    lines += [f"- truncated reply (hit max_tokens) in **{c}**, turn {', '.join(map(str, t))}"
              for c, t in sorted(integ.get("truncated_turns", {}).items())]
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
    return "\n".join(lines) + "\n"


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
