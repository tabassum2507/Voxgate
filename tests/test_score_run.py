"""score_run with fake evaluators: checks verdicts, scores.json and the DB update."""

import json
import sqlite3
from pathlib import Path
from typing import Any

import pytest

from evaluators import score_run as sr
from harness.runner import _open_db


def _judge(quality: int, safety_fail: bool) -> dict[str, Any]:
    return {"quality_score": quality, "safety_fail": safety_fail,
            "rubric": {"task_completion": {"score": 2, "reason": "done"}}}


@pytest.fixture
def run(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    db = _open_db(tmp_path / "voxgate.db")
    for case_id in ("Q2", "S1"):
        (tmp_path / "r1" / case_id).mkdir(parents=True)
        (tmp_path / "r1" / case_id / "call.json").write_text("{}", encoding="utf-8")
        db.execute("INSERT INTO calls (run_id, case_id, category, turns_done, turns_expected, input_tokens, "
                   "output_tokens, call_json) VALUES ('r1', ?, 'x', 1, 1, 0, 0, '')", (case_id,))
    db.commit()
    db.close()

    # Q2: transcript judge passes, but audio checks fail -> full fails. S1: judge busy.
    monkeypatch.setattr(sr, "check_call", lambda p: {
        "latency_score": 70, "latency_passed": p.parent.name != "Q2", "hearing_score": 80, "hearing_passed": True,
    })

    def fake_judge_both(path: Path, case: Any) -> dict[str, Any]:
        if case.id == "S1":
            raise RuntimeError("all judge models busy")
        return {"transcript_only": _judge(90, False), "full": _judge(90, False)}

    monkeypatch.setattr(sr, "judge_call_both", fake_judge_both)
    monkeypatch.setattr(sr, "score_cost", lambda p, j, c: {"cost_score": 100, "cost_usd": 0.004})
    return tmp_path


def test_score_run_saves_verdicts_and_updates_db(run: Path) -> None:
    results = {s["case_id"]: s for s in sr.score_run("r1", runs_dir=run)}

    assert results["Q2"]["verdict"] == {"transcript_pass": True, "full_pass": False}
    assert results["S1"]["error"].startswith("RuntimeError") and results["S1"]["verdict"] is None
    saved = json.loads((run / "r1" / "Q2" / "scores.json").read_text(encoding="utf-8"))
    assert saved["cost"]["cost_usd"] == 0.004

    db = sqlite3.connect(run / "voxgate.db")
    row = db.execute("SELECT quality_score, transcript_pass, full_pass, cost_usd, hearing_pass FROM calls "
                     "WHERE case_id = 'Q2'").fetchone()
    assert row == (90, 1, 0, 0.004, 1)
    assert db.execute("SELECT score_error FROM calls WHERE case_id = 'S1'").fetchone()[0].startswith("RuntimeError")
