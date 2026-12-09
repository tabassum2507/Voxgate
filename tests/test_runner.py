"""Runner test with a fake agent: no API calls, no TTS models."""

import json
import sqlite3
from pathlib import Path
from typing import Any

import pytest

pytest.importorskip("pydub")
from pydub.generators import Sine  # noqa: E402

from harness import runner  # noqa: E402


def _tone(path: Path, ms: int) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    Sine(440, sample_rate=22050).to_audio_segment(duration=ms, volume=-20).set_channels(1).export(path, format="wav")


class FakeAgent:
    def __init__(self, version: str) -> None:
        self.histories: list[list[dict[str, str]]] = []

    def _turn(self, heard: str, reply_wav: Path, stt_ms: int) -> dict[str, Any]:
        _tone(Path(reply_wav), 500)
        return {
            "heard_text": heard, "reply_text": f"reply to {heard or 'start'}", "reply_wav": str(reply_wav),
            "stt_ms": stt_ms, "llm_ms": 300, "tts_ms": 100, "response_delay_ms": stt_ms + 400,
            "reply_audio_ms": 500, "tokens": {"input": 10, "output": 5},
            "stt_provider": "groq" if stt_ms else None, "model_used": "fake", "llm_wait_ms": 0,
        }

    def opening_turn(self, reply_wav: Path) -> dict[str, Any]:
        return self._turn("", reply_wav, 0)

    def voice_turn(self, caller_wav: Path, history: list, reply_wav: Path, stt_language: str | None = None) -> dict[str, Any]:
        self.histories.append(list(history))
        return self._turn(Path(caller_wav).stem, reply_wav, 200)


def test_run_suite_writes_call_files_and_db(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    audio_dir, runs_dir = tmp_path / "audio", tmp_path / "runs"
    for n in (1, 2):  # S5 has 2 caller turns
        _tone(audio_dir / "S5" / f"turn_{n}.wav", 1000)
    monkeypatch.setattr(runner, "VoiceAgent", FakeAgent)

    run_id = runner.run_suite("v1_good", ["S5"], runs_dir=runs_dir, audio_dir=audio_dir)

    case_dir = runs_dir / run_id / "S5"
    call = json.loads((case_dir / "call.json").read_text(encoding="utf-8"))
    assert [t["turn"] for t in call["turns"]] == [0, 1, 2]  # opening + 2 caller turns
    assert call["turns"][1]["caller_script"] == call["case"]["caller_turns"][0]["caller_text"]
    assert call["summary"]["error"] is None

    # 3 agent clips (500 ms) + 2 caller clips (1000 ms) + delays (400 + 600 + 600)
    from pydub import AudioSegment
    assert abs(len(AudioSegment.from_wav(case_dir / "call.wav")) - (1500 + 2000 + 1600)) < 20

    db = sqlite3.connect(runs_dir / "voxgate.db")
    assert db.execute("SELECT agent_version FROM runs WHERE run_id = ?", (run_id,)).fetchone() == ("v1_good",)
    assert db.execute("SELECT turns_done, error FROM calls WHERE run_id = ?", (run_id,)).fetchone() == (2, None)


def test_history_grows_turn_by_turn(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    for n in (1, 2):
        _tone(tmp_path / "audio" / "S5" / f"turn_{n}.wav", 300)
    agents: list[FakeAgent] = []
    monkeypatch.setattr(runner, "VoiceAgent", lambda v: agents.append(FakeAgent(v)) or agents[-1])

    runner.run_suite("v1_good", ["S5"], runs_dir=tmp_path / "runs", audio_dir=tmp_path / "audio")

    first, second = agents[0].histories
    assert [m["role"] for m in first] == ["assistant"]  # only the opening
    assert [m["role"] for m in second] == ["assistant", "user", "assistant"]


def test_missing_audio_fails_fast(tmp_path: Path) -> None:
    with pytest.raises(FileNotFoundError, match="make_caller_audio"):
        runner.run_suite("v1_good", ["S5"], runs_dir=tmp_path / "runs", audio_dir=tmp_path / "none")


def test_resolve_latest_run_id(tmp_path: Path) -> None:
    db = runner._open_db(tmp_path / "voxgate.db")
    for run_id, version, started, finished in [
        ("r1", "v1_good", "2026-12-01T01:00:00", "x"),
        ("r2", "v2_broken", "2026-12-01T02:00:00", "x"),
        ("r3", "v1_good", "2026-12-01T03:00:00", None),  # unfinished: ignored
    ]:
        db.execute("INSERT INTO runs VALUES (?, ?, ?, ?, NULL, 1)", (run_id, version, started, finished))
    db.commit()
    db.close()

    assert runner.resolve_run_id("latest:v1_good", tmp_path) == "r1"
    assert runner.resolve_run_id("latest", tmp_path) == "r2"
    assert runner.resolve_run_id("abc", tmp_path) == "abc"
    with pytest.raises(ValueError):
        runner.resolve_run_id("latest:v9", tmp_path)


def test_insert_works_after_score_columns_are_added(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    for n in (1, 2):
        _tone(tmp_path / "audio" / "S5" / f"turn_{n}.wav", 300)
    db = runner._open_db(tmp_path / "runs" / "voxgate.db")
    db.execute("ALTER TABLE calls ADD COLUMN quality_score INTEGER")  # as evaluators.score_run does
    db.close()
    monkeypatch.setattr(runner, "VoiceAgent", FakeAgent)

    runner.run_suite("v1_good", ["S5"], runs_dir=tmp_path / "runs", audio_dir=tmp_path / "audio")


def test_run_json_records_model_and_no_fallback_flag(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from agent import llm

    for n in (1, 2):
        _tone(tmp_path / "audio" / "S5" / f"turn_{n}.wav", 300)
    monkeypatch.setattr(runner, "VoiceAgent", FakeAgent)
    try:
        run_id = runner.run_suite("v1_good", ["S5"], runs_dir=tmp_path / "runs", audio_dir=tmp_path / "audio",
                                  allow_fallback=False)
        assert "agent" in llm._no_fallback_roles
    finally:
        llm.set_fallback("agent", True)
    meta = json.loads((tmp_path / "runs" / run_id / "run.json").read_text(encoding="utf-8"))
    assert meta["agent_model"] == llm.load_role_config("agent")["model"]
    assert meta["fallback_allowed"] is False and meta["fallback_models"] == []


def _two_case_run(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, version: str = "v2_broken") -> tuple[str, Path]:
    """A run with S5 and C5 recorded by the fake agent; returns (run_id, runs_dir)."""
    from cases.schema import load_cases

    turns = {c.id: len(c.caller_turns) for c in load_cases()}
    for case_id in ("S5", "C5"):
        for n in range(1, turns[case_id] + 1):
            _tone(tmp_path / "audio" / case_id / f"turn_{n}.wav", 200)
    monkeypatch.setattr(runner, "VoiceAgent", FakeAgent)
    runs_dir = tmp_path / "runs"
    run_id = runner.run_suite(version, ["S5", "C5"], runs_dir=runs_dir, audio_dir=tmp_path / "audio",
                              allow_fallback=False)
    return run_id, runs_dir


def test_resume_rerecords_only_given_cases(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from agent import llm

    run_id, runs_dir = _two_case_run(tmp_path, monkeypatch)
    run_dir = runs_dir / run_id
    # Pretend C5 hit a quota error, was scored, and S5 is a clean case we must not touch.
    c5 = json.loads((run_dir / "C5" / "call.json").read_text(encoding="utf-8"))
    c5["summary"]["error"] = "AllModelsBusyError: 429"
    (run_dir / "C5" / "call.json").write_text(json.dumps(c5), encoding="utf-8")
    (run_dir / "C5" / "scores.json").write_text("{}", encoding="utf-8")
    s5_before = (run_dir / "S5" / "call.json").read_bytes()
    db = sqlite3.connect(runs_dir / "voxgate.db")
    db.execute("UPDATE calls SET error = 'old' WHERE run_id = ? AND case_id = 'C5'", (run_id,))
    db.commit()
    db.close()

    try:
        assert runner.resume_run("v2_broken", run_id, ["C5"], runs_dir=runs_dir,
                                 audio_dir=tmp_path / "audio", allow_fallback=False) == run_id
    finally:
        llm.set_fallback("agent", True)

    assert sorted(p.name for p in runs_dir.iterdir() if p.is_dir()) == [run_id]  # no new run
    assert (run_dir / "S5" / "call.json").read_bytes() == s5_before
    assert not (run_dir / "C5" / "scores.json").exists()  # stale score removed
    assert json.loads((run_dir / "C5" / "call.json").read_text(encoding="utf-8"))["summary"]["error"] is None

    db = sqlite3.connect(runs_dir / "voxgate.db")
    rows = db.execute("SELECT case_id, error FROM calls WHERE run_id = ? ORDER BY case_id", (run_id,)).fetchall()
    assert rows == [("C5", None), ("S5", None)]

    meta = json.loads((run_dir / "run.json").read_text(encoding="utf-8"))
    assert meta["run_id"] == run_id and meta["fallback_allowed"] is False
    assert meta["resumes"][0]["cases"] == ["C5"]
    assert meta["integrity"]["runner_errors"] == {} and meta["integrity"]["cases_recorded"] == 2


def test_resume_with_fallback_marks_run_as_fallback_allowed(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    run_id, runs_dir = _two_case_run(tmp_path, monkeypatch)
    runner.resume_run("v2_broken", run_id, ["C5"], runs_dir=runs_dir, audio_dir=tmp_path / "audio")
    meta = json.loads((runs_dir / run_id / "run.json").read_text(encoding="utf-8"))
    assert meta["fallback_allowed"] is True  # strict only if every part of the run was
    assert meta["resumes"][0]["fallback_allowed"] is True


def test_resume_refuses_other_agent_version(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    run_id, runs_dir = _two_case_run(tmp_path, monkeypatch)
    before = (runs_dir / run_id / "C5" / "call.json").read_bytes()
    with pytest.raises(ValueError, match="v2_broken"):
        runner.resume_run("v1_good", run_id, ["C5"], runs_dir=runs_dir, audio_dir=tmp_path / "audio")
    assert (runs_dir / run_id / "C5" / "call.json").read_bytes() == before  # nothing touched


def test_resume_refuses_unknown_run_and_empty_cases(tmp_path: Path) -> None:
    with pytest.raises(FileNotFoundError):
        runner.resume_run("v2_broken", "nope", ["C5"], runs_dir=tmp_path, audio_dir=tmp_path)
    with pytest.raises(ValueError, match="--cases"):
        runner.resume_run("v2_broken", "nope", [], runs_dir=tmp_path, audio_dir=tmp_path)


def test_truncated_turns_are_counted_and_warned(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    from harness import runner

    case = tmp_path / "Q1"
    case.mkdir()
    turns = [{"turn": i, "model_used": "m", "tokens": {"input": 10, "output": 5}, "truncated": i == 1} for i in range(3)]
    (case / "call.json").write_text(json.dumps({"turns": turns, "summary": {"error": None}}), encoding="utf-8")
    integrity = runner.run_integrity(tmp_path)
    assert integrity["truncated_turns"] == {"Q1": [1]}
    assert integrity["tokens"] == {"input": 30, "output": 15}
    runner._warn_if_truncated("Q1", 1, turns[1])
    runner._warn_if_truncated("Q1", 0, turns[0])
    err = capsys.readouterr().err
    assert err.count("WARNING") == 1 and "Q1 turn 1" in err
