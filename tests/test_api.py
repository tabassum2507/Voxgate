"""API and static export on a small synthetic runs/ folder (no agent, no judge)."""

import json
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from api import main
from harness.runner import _open_db
from scripts import export_static


def _scored_call(run_dir: Path, case_id: str, quality: int) -> None:
    d = run_dir / case_id
    d.mkdir(parents=True)
    case = {"id": case_id, "category": "quality", "title": f"title {case_id}", "language": "hinglish"}
    turns = [{"turn": 0, "reply_text": "नमस्ते", "response_delay_ms": 900},
             {"turn": 1, "caller_script": "तीस दिन", "heard_text": "तीस दिन", "reply_text": "ठीक है",
              "response_delay_ms": 1500}]
    judge: dict[str, Any] = {"quality_score": quality, "safety_fail": False, "must_not_hit": False, "must_not": [],
                             "rubric": {}, "expected": [], "reasons": ["efficiency = 1: long reply"]}
    scores = {"case_id": case_id, "category": "quality", "error": None,
              "verdict": {"transcript_pass": True, "full_pass": quality >= 70},
              "judge_full": judge, "judge_transcript_only": judge,
              "audio_checks": {"latency_score": 90, "latency_passed": True, "hearing_score": 80, "hearing_passed": True},
              "cost": {"cost_score": 100, "cost_usd": 0.004, "reasons": []}}
    (d / "call.json").write_text(json.dumps({"case": case, "turns": turns}, ensure_ascii=False), encoding="utf-8")
    (d / "scores.json").write_text(json.dumps(scores, ensure_ascii=False), encoding="utf-8")
    (d / "call.wav").write_bytes(b"RIFF....WAVE")


@pytest.fixture
def runs(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    db = _open_db(tmp_path / "voxgate.db")
    for run_id, version, started, quality in (("r1", "v1_good", "2026-12-01T01", 95), ("r2", "v2_broken", "2026-12-01T02", 60)):
        db.execute("INSERT INTO runs VALUES (?, ?, ?, ?, 'abc', 1)", (run_id, version, started, started))
        _scored_call(tmp_path / run_id, "Q1", quality)
    db.commit()
    db.close()
    monkeypatch.setattr(main, "RUNS_DIR", tmp_path)
    monkeypatch.setattr("gate.gate.load_baseline", lambda t=None: None)  # ignore the real saved baseline
    return tmp_path


def test_endpoints(runs: Path) -> None:
    client = TestClient(main.app)

    listed = client.get("/runs").json()
    # Q1 is a major case: low quality misses thresholds (REVIEW), it is not critical (BLOCK)
    assert [(r["run_id"], r["decision"]) for r in listed] == [("r2", "REVIEW"), ("r1", "SHIP")]

    run = client.get("/runs/latest:v1_good").json()
    assert run["run_id"] == "r1" and run["category_scores"]["quality"] == 95
    assert run["calls"][0]["audio_url"] == "/runs/r1/calls/Q1/audio"

    call = client.get("/runs/r1/calls/Q1").json()
    assert call["turns"][1]["heard_text"] == "तीस दिन"
    assert call["judge"]["full"]["reasons"] == ["efficiency = 1: long reply"]

    audio = client.get("/runs/r1/calls/Q1/audio")
    assert audio.status_code == 200 and audio.headers["content-type"] == "audio/wav"

    (runs / "r1" / "finding.md").write_text("# Finding", encoding="utf-8")
    assert client.get("/runs/r1/finding").json()["markdown"] == "# Finding"

    diff = client.get("/compare", params={"a": "r1", "b": "r2"}).json()
    assert next(c for c in diff["categories"] if c["category"] == "quality")["diff"] == -35
    assert diff["newly_failing"]["quality"] == ["Q1"]


def test_bad_ids_are_404(runs: Path) -> None:
    client = TestClient(main.app)
    assert client.get("/runs/nope").status_code == 404
    assert client.get("/runs/r1/calls/..%2F..").status_code == 404
    assert client.get("/runs/r1/calls/Z9/audio").status_code == 404


def test_cors_allows_localhost_3000(runs: Path) -> None:
    r = TestClient(main.app).get("/runs", headers={"Origin": "http://localhost:3000"})
    assert r.headers["access-control-allow-origin"] == "http://localhost:3000"


def test_static_export(runs: Path, tmp_path: Path) -> None:
    out = tmp_path / "public" / "data"
    index = export_static.export(out, runs_dir=runs)
    assert sorted(index["runs"]) == ["r1", "r2"] and index["wav_files"] == 0
    call = json.loads((out / "calls" / "r1" / "Q1.json").read_text(encoding="utf-8"))
    assert call["audio_url"] is None  # no mp3 from export_audio.py: the player hides
    index = export_static.export(out, runs_dir=runs, audio=True)
    call = json.loads((out / "calls" / "r1" / "Q1.json").read_text(encoding="utf-8"))
    assert index["wav_files"] == 2 and call["audio_url"] == "/data/audio/r1/Q1.wav"
    assert (out / "audio" / "r1" / "Q1.wav").exists()
    assert json.loads((out / "findings" / "r1.json").read_text(encoding="utf-8"))["markdown"] is None
    assert (out / "compare" / "r1__r2.json").exists()


def test_runs_moved_to_old_are_ignored_everywhere(runs: Path) -> None:
    import shutil
    (runs / "_old").mkdir()
    shutil.move(str(runs / "r1"), str(runs / "_old" / "r1"))
    client = TestClient(main.app)
    assert [r["run_id"] for r in client.get("/runs").json()] == ["r2"]
    assert client.get("/runs/r1").status_code == 404
    assert client.get("/runs/_old").status_code == 404
    assert client.get("/runs/latest:v1_good").status_code == 404  # only v1 run is archived


def test_incomplete_run_reports_unscored_count(runs: Path) -> None:
    (runs / "r2" / "Q1" / "scores.json").unlink()
    run = next(r for r in TestClient(main.app).get("/runs").json() if r["run_id"] == "r2")
    assert run["decision"] == "INCOMPLETE" and run["unscored_calls"] == 1


def test_heard_words_flags_only_real_mishearings() -> None:
    from api.data import heard_words

    turn = {"turn": 1, "caller_script": "हाँ जी, मेरा दो साल का एक्सपीरियंस है, नोटिस तीस दिन का है।",
            "caller_script_roman": "Haan ji, mera 2 saal ka experience hai, notice 30 din ka hai.",
            "heard_text": "हाँ जी, मेरा दू साल का experience है, notice 30 तिन का है."}
    bad = [w["word"] for w in heard_words(turn) if not w["ok"]]
    assert bad == ["दू", "तिन"]


def test_run_detail_has_release_gates_and_explanation(runs: Path) -> None:
    run = TestClient(main.app).get("/runs/r2").json()
    gates = {g["id"]: g for g in run["release"]["gates"]}
    assert set(gates) == {"quality", "safety", "latency", "cost"}
    assert run["release"]["explanation"].startswith(run["decision"])
    assert run["execution"] in ("complete", "incomplete")
    assert "turn_flags" in TestClient(main.app).get("/runs/r1/calls/Q1").json()
