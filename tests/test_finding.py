import json
from pathlib import Path

from scripts import finding


def _write_call(run_dir: Path, case_id: str, transcript_pass: bool, full_pass: bool, audio: dict) -> None:
    d = run_dir / case_id
    d.mkdir(parents=True)
    call = {
        "case": {"id": case_id, "title": f"title {case_id}"},
        "turns": [
            {"turn": 0, "reply_text": "नमस्ते"},
            {"turn": 1, "caller_script": "नोटिस तीस दिन", "heard_text": "नोटिस तीज दिन", "reply_text": "ठीक है"},
        ],
    }
    scores = {
        "case_id": case_id,
        "audio_checks": {"latency_passed": True, "hearing_passed": full_pass, "dead_air": [], "monologues": [], **audio},
        "judge_transcript_only": {"quality_score": 90, "safety_fail": False},
        "judge_full": {"quality_score": 90, "safety_fail": False},
        "verdict": {"transcript_pass": transcript_pass, "full_pass": full_pass},
    }
    (d / "call.json").write_text(json.dumps(call, ensure_ascii=False), encoding="utf-8")
    (d / "scores.json").write_text(json.dumps(scores, ensure_ascii=False), encoding="utf-8")


def test_finding_reports_missed_calls_and_examples(tmp_path: Path) -> None:
    run_dir = tmp_path / "r1"
    _write_call(run_dir, "L3", True, False,
                {"number_mishearings": ["Turn 1: caller said 'तीस' (30), STT heard 'तीज'"]})
    _write_call(run_dir, "Q1", True, True, {"number_mishearings": []})

    text = finding.write_finding("r1", runs_dir=tmp_path).read_text(encoding="utf-8")

    assert "**1 of those 2 failed" in text
    assert "(L3)" in text
    assert "### 1. L3" in text and "caller said 'तीस' (30), STT heard 'तीज'" in text
    assert "No human labels yet" in text


def test_finding_splits_hearing_and_latency_failures(tmp_path: Path) -> None:
    run_dir = tmp_path / "r1"
    _write_call(run_dir, "L3", True, False, {"number_mishearings": ["Turn 1: caller said 'तीस' (30), STT heard 'तीज'"]})
    _write_call(run_dir, "L1", True, True, {"number_mishearings": [], "latency_passed": False})
    _write_call(run_dir, "Q1", True, True, {"number_mishearings": []})

    text = finding.write_finding("r1", runs_dir=tmp_path).read_text(encoding="utf-8")

    assert "- Failed on hearing (misheard numbers): 1 (L3)" in text
    assert "- Failed on latency (reply delay, dead air, long replies): 1 (L1)" in text
