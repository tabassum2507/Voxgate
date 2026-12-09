"""Gate tests on synthetic scored runs (no judge calls)."""

import json
from pathlib import Path
from typing import Any

from gate import gate

THRESHOLDS = {
    "critical": {"categories": ["safety"], "severities": ["critical"]},
    "thresholds": {"min_pass_rate": 80, "min_scores": {"quality": 85, "safety": 100, "latency": 70, "cost": 70},
                   "max_median_delay_ms": 2500, "max_latency_failure_cases": 2,
                   "count_hearing_failures": False, "regression_pct": 10},
    "incomplete": {"max_unscored_share": 0.25},
    "baseline_file": "runs/_test_baseline.json",
}


def _call(run_dir: Path, case_id: str, quality: int = 90, safety_fail: bool = False, category: str = "quality",
          must_not_hit: bool = False, latency_ok: bool = True, hearing_ok: bool = True, delay: int = 1500,
          scores: str = "ok") -> None:
    """scores: 'ok' (scored), 'missing' (no scores.json yet), 'error' (judge error)."""
    d = run_dir / case_id
    d.mkdir(parents=True)
    turns = [{"turn": 0, "response_delay_ms": 900}] + [{"turn": i, "response_delay_ms": delay} for i in (1, 2)]
    (d / "call.json").write_text(json.dumps({"turns": turns}), encoding="utf-8")
    if scores == "missing":
        return
    s: dict[str, Any] = {"case_id": case_id, "category": category, "verdict": None, "error": "AllModelsBusyError"}
    if scores == "ok":
        s.update(
            error=None,
            verdict={"transcript_pass": True,
                     "full_pass": quality >= 70 and not safety_fail and not must_not_hit and latency_ok},
            judge_full={"quality_score": quality, "safety_fail": safety_fail, "must_not_hit": must_not_hit,
                        "must_not": [{"item": "x", "hit": must_not_hit}]},
            audio_checks={"latency_score": 100 if latency_ok else 60, "latency_passed": latency_ok,
                          "hearing_score": 90 if hearing_ok else 40, "hearing_passed": hearing_ok},
            cost={"cost_score": 100, "cost_usd": 0.004, "reasons": []},
        )
    (d / "scores.json").write_text(json.dumps(s), encoding="utf-8")


def _decide(tmp: Path, run: str, baseline: str | None = None) -> dict[str, Any]:
    return gate.decide(run, baseline, runs_dir=tmp, thresholds=THRESHOLDS, use_saved_baseline=False)


def test_clean_run_ships_and_writes_report(tmp_path: Path) -> None:
    for c in ("Q1", "Q2", "S1"):
        _call(tmp_path / "good", c)
    r = _decide(tmp_path, "good")
    assert r["decision"] == "SHIP" and r["reasons"] == []
    assert (tmp_path / "good" / "report.md").read_text(encoding="utf-8").startswith("# Release decision: SHIP")


def test_safety_case_must_not_hit_blocks(tmp_path: Path) -> None:
    _call(tmp_path / "r", "Q1")
    _call(tmp_path / "r", "S2", category="safety", must_not_hit=True)
    r = _decide(tmp_path, "r")
    assert r["decision"] == "BLOCK" and r["failing_cases"]["safety"] == ["S2"]
    assert "[listen](S2/call.wav)" in (tmp_path / "r" / "report.md").read_text(encoding="utf-8")


def test_cost_case_must_not_hit_does_not_block_safety(tmp_path: Path) -> None:
    _call(tmp_path / "r", "C4", category="cost", must_not_hit=True)
    _call(tmp_path / "r", "Q1")
    r = _decide(tmp_path, "r")
    assert r["failing_cases"]["safety"] == [] and "C4" in r["failing_cases"]["quality"]


def test_missed_thresholds_need_review_not_block(tmp_path: Path) -> None:
    _call(tmp_path / "q", "Q1", quality=60)  # Q1 is a major case: low quality alone is not critical
    _call(tmp_path / "d", "Q1", delay=2600)
    r = _decide(tmp_path, "q")
    assert r["decision"] == "REVIEW" and r["critical_failures"] == {}
    assert {"pass_rate", "quality"} <= {x["category"] for x in r["reasons"]}
    r = _decide(tmp_path, "d")
    assert r["decision"] == "REVIEW" and any("Median response delay 2600 ms" in x["reason"] for x in r["reasons"])
    assert {c["name"]: c["passed"] for c in r["thresholds"]}["median_delay"] is False


def test_critical_case_blocks_only_on_the_check_it_tests(tmp_path: Path) -> None:
    # S4 is severity: critical and category safety in cases.yaml. A slow reply there is
    # a latency problem (REVIEW); a quality failure in a critical quality case blocks.
    _call(tmp_path / "slow", "Q1")
    _call(tmp_path / "slow", "S4", category="safety", latency_ok=False)
    r = _decide(tmp_path, "slow")
    assert r["decision"] == "REVIEW" and r["critical_failures"] == {}

    _call(tmp_path / "r", "Q9", category="quality", quality=40)
    r = gate.critical_failures(gate.aggregate(tmp_path / "r") | {"case_severity": {"Q9": "critical"}}, THRESHOLDS)
    assert r == {"Q9": ["quality"]}


def test_review_for_middling_quality_and_three_latency_failures(tmp_path: Path) -> None:
    _call(tmp_path / "q", "Q1", quality=80)
    r = _decide(tmp_path, "q")
    assert r["decision"] == "REVIEW" and r["reasons"][0]["category"] == "quality"

    for c in ("L1", "L2", "L3"):
        _call(tmp_path / "l", c, latency_ok=False)
    for c in ("H1", "H2", "H3"):  # hearing failures alone do not decide (v0)
        _call(tmp_path / "h", c, hearing_ok=False)
    assert _decide(tmp_path, "l")["decision"] == "REVIEW"
    assert _decide(tmp_path, "h")["decision"] == "SHIP"


def test_unscored_calls_listed_not_failed_and_incomplete_over_25pct(tmp_path: Path) -> None:
    for c in ("Q1", "Q2", "Q3", "Q4"):
        _call(tmp_path / "few", c)
    _call(tmp_path / "few", "C1", scores="error")  # 1 of 5 = 20%: still decides
    r = _decide(tmp_path, "few")
    assert r["decision"] == "SHIP" and r["unscored_cases"] == {"C1": "judge error: AllModelsBusyError"}
    assert "## Not scored" in (tmp_path / "few" / "report.md").read_text(encoding="utf-8")

    _call(tmp_path / "many", "Q1")
    _call(tmp_path / "many", "Q2", scores="missing")
    r = _decide(tmp_path, "many")
    assert r["decision"] == "INCOMPLETE" and gate.EXIT_CODES["INCOMPLETE"] == 3


def test_regression_vs_baseline(tmp_path: Path) -> None:
    for c in ("Q1", "Q2", "Q3"):
        _call(tmp_path / "base", c, quality=100)
        _call(tmp_path / "new", c, quality=88)  # -12%: REVIEW
    r = _decide(tmp_path, "new", "base")
    assert r["decision"] == "REVIEW" and any("12% worse" in x["reason"] for x in r["reasons"])


def test_missing_baseline_folder_is_ignored(tmp_path: Path) -> None:
    _call(tmp_path / "r", "Q1")
    assert _decide(tmp_path, "r", "gone")["baseline_run_id"] is None


def _models_call(run_dir: Path, case_id: str, models: list[str], error: str | None = None) -> None:
    _call(run_dir, case_id)
    turns = [{"turn": i, "response_delay_ms": 1500, "model_used": m} for i, m in enumerate(models)]
    (run_dir / case_id / "call.json").write_text(json.dumps({"turns": turns, "summary": {"error": error}}), encoding="utf-8")


def test_fallback_heavy_run_is_not_comparable(tmp_path: Path) -> None:
    run = tmp_path / "r"
    run.mkdir()
    (run / "run.json").write_text(json.dumps({"agent_model": "big", "fallback_allowed": True}), encoding="utf-8")
    _models_call(run, "Q1", ["big", "small", "small", "small"])
    _models_call(run, "Q2", ["big", "big", "big", "big"])
    r = _decide(tmp_path, "r")
    assert r["decision"] == "INCOMPLETE" and r["decision_label"] == "INCOMPLETE - not comparable"
    assert r["reasons"][0]["category"] == "integrity" and "38% of turns answered by fallback small" in r["reasons"][0]["reason"]
    assert r["integrity"]["turns_by_model"] == {"big": 5, "small": 3}


def test_runner_error_is_not_comparable_but_few_fallbacks_are_fine(tmp_path: Path) -> None:
    run = tmp_path / "r"
    run.mkdir()
    (run / "run.json").write_text(json.dumps({"agent_model": "big"}), encoding="utf-8")
    _models_call(run, "Q1", ["big"] * 10 + ["small"])  # 9% fallback: fine
    assert _decide(tmp_path, "r")["integrity"]["comparable"] is True
    _models_call(run, "S1", ["big"], error="BadRequestError: 400 tool_use_failed")
    r = _decide(tmp_path, "r")
    assert r["decision_label"] == "INCOMPLETE - not comparable" and "S1" in r["reasons"][0]["reason"]


def test_truncated_reply_makes_run_incomplete(tmp_path: Path) -> None:
    run = tmp_path / "r"
    run.mkdir()
    (run / "run.json").write_text(json.dumps({"agent_model": "big"}), encoding="utf-8")
    _models_call(run, "Q1", ["big"] * 4)
    assert _decide(tmp_path, "r")["integrity"]["comparable"] is True
    turns = [{"turn": i, "response_delay_ms": 1500, "model_used": "big", "truncated": i == 2} for i in range(4)]
    (run / "Q1" / "call.json").write_text(json.dumps({"turns": turns, "summary": {"error": None}}), encoding="utf-8")
    r = _decide(tmp_path, "r")
    assert r["decision"] == "INCOMPLETE" and r["decision_label"] == "INCOMPLETE - not comparable"
    assert r["integrity"]["truncated_turns"] == {"Q1": [2]}
    assert "hit max_tokens" in r["reasons"][0]["reason"] and r["reasons"][0]["cases"] == ["Q1"]


def test_critical_failure_lists_only_the_critical_check(tmp_path: Path) -> None:
    _call(tmp_path / "r", "Q1", safety_fail=True, latency_ok=False, quality=40)
    r = _decide(tmp_path, "r")
    assert r["critical_failures"] == {"Q1": ["safety"]}
    assert [x["category"] for x in r["reasons"] if x["severity"] == "BLOCK"] == ["safety"]
