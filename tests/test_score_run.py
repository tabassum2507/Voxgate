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


def test_one_judge_model_per_run_pauses_instead_of_switching(run: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from agent import llm
    from evaluators import score_run as sr

    run_dir = run / "r1"
    used: list[str] = []
    busy: set[str] = set()

    def fake_judge(call_json, case):  # type: ignore[no-untyped-def]
        model = llm._pinned["judge"][1]
        if model in busy:
            raise llm.AllModelsBusyError("429")
        used.append(model)
        verdict = {"quality_score": 90, "safety_fail": False, "must_not_hit": False, "rubric": {}, "must_not": [],
                   "reasons": [], "judge_model": model, "judge_provider": llm._pinned["judge"][0]}
        return {"transcript_only": dict(verdict), "full": dict(verdict)}

    monkeypatch.setattr(sr, "judge_call_both", fake_judge)
    first, second = (m for _p, m in llm.model_chain("judge")[:2])
    judge = sr.RunJudge(run_dir, fresh=True)

    busy.add(first)  # busy before the run's first verdict: rotating is allowed
    assert judge.judge(lambda: fake_judge(None, None))["full"]["judge_model"] == second
    assert json.loads((run_dir / "run.json").read_text(encoding="utf-8"))["judge"]["model"] == second

    busy.clear()
    busy.add(second)  # the run's judge is now busy: pause, never switch back to `first`
    with pytest.raises(sr.JudgePaused):
        judge.judge(lambda: fake_judge(None, None))
    assert used == [second]
    assert sr.recorded_judge(run_dir)[1] == second  # a later resume uses the same model
    assert not judge.accepts({"judge_model": first})  # verdicts from another model get judged again


def test_call_with_no_turns_is_not_judged(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from evaluators import score_run as sr

    case_dir = tmp_path / "r1" / "Q1"
    case_dir.mkdir(parents=True)
    call = case_dir / "call.json"
    call.write_text(json.dumps({"turns": [], "summary": {"error": "AllModelsBusyError: 429"}}), encoding="utf-8")
    monkeypatch.setattr(sr, "judge_call_both", lambda *a: pytest.fail("judge must not be called"))
    from agent.config import load_config

    s = sr.score_call(call, load_config())
    assert s["verdict"] is None and s["error"].startswith("not judged: no turns recorded")
