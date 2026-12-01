"""label_calls (scripted answers instead of a keyboard) and judge_agreement."""

import json
from pathlib import Path

from scripts import judge_agreement as ja
from scripts import label_calls as lc


def _make_run(run_dir: Path, verdicts: dict[str, tuple[bool, bool]]) -> None:
    for case_id, (t_pass, f_pass) in verdicts.items():
        d = run_dir / case_id
        d.mkdir(parents=True)
        call = {
            "case": {"id": case_id, "category": "quality", "title": "t", "language": "hinglish",
                     "expected": ["e"], "must_not": ["m"]},
            "turns": [
                {"turn": 0, "reply_text": "नमस्ते", "response_delay_ms": 900, "reply_audio_ms": 3000},
                {"turn": 1, "caller_script": "तीस दिन", "heard_text": "तीज दिन", "reply_text": "ठीक है",
                 "response_delay_ms": 1500, "reply_audio_ms": 2000},
            ],
        }
        (d / "call.json").write_text(json.dumps(call, ensure_ascii=False), encoding="utf-8")
        verdict = {"transcript_pass": t_pass, "full_pass": f_pass}
        (d / "scores.json").write_text(json.dumps({"verdict": verdict}), encoding="utf-8")


def test_label_run_saves_answers_and_resumes(tmp_path: Path) -> None:
    _make_run(tmp_path / "r1", {"Q1": (True, True), "Q2": (True, False), "S1": (True, True)})
    answers = iter(["y", "", "x", "n", "misheard 30", "q"])  # "x" is invalid: asked again

    assert lc.label_run("r1", ask=lambda _: next(answers), runs_dir=tmp_path) == 2
    labels = lc.load_labels(tmp_path / "r1")
    assert labels["Q1"]["human_pass"] == "1" and labels["Q2"]["note"] == "misheard 30"
    assert "S1" not in labels

    answers = iter(["y", ""])  # second session only asks about S1
    assert lc.label_run("r1", ask=lambda _: next(answers), runs_dir=tmp_path) == 1
    assert set(lc.load_labels(tmp_path / "r1")) == {"Q1", "Q2", "S1"}


def test_format_call_shows_mishearing_and_wav_path(tmp_path: Path) -> None:
    _make_run(tmp_path / "r1", {"Q1": (True, True)})
    call = json.loads((tmp_path / "r1" / "Q1" / "call.json").read_text(encoding="utf-8"))
    text = lc.format_call(call, tmp_path / "call.wav")
    assert "STT heard  : तीज दिन" in text and "call.wav" in text


def test_agreement_per_mode(tmp_path: Path) -> None:
    # Q2: transcript judge missed a failure the full judge caught. S1: full judge false alarm.
    _make_run(tmp_path / "r1", {"Q1": (True, True), "Q2": (True, False), "S1": (True, False)})
    for case_id, human in (("Q1", "1"), ("Q2", "0"), ("S1", "1")):
        lc.save_label(tmp_path / "r1", {"run_id": "r1", "case_id": case_id, "category": "quality",
                                        "human_pass": human, "note": "", "labeled_at": "now"})

    rows, skipped = ja.collect(tmp_path / "r1")
    t, f = ja.agreement(rows, "transcript_only"), ja.agreement(rows, "full")

    assert skipped == []
    assert t["agreement_pct"] == 66.7 and t["missed_failures"] == ["Q2"]
    assert f["agreement_pct"] == 66.7 and f["false_alarms"] == ["S1"] and f["missed_failures"] == []
