"""api/release.py helpers and scripts/export_audio.py (no agent, no judge)."""

import shutil
from pathlib import Path

import pytest
from pydub.generators import Sine

from api.release import _join, turn_flags
from scripts.export_audio import to_mp3


def test_turn_flags_group_audio_findings_by_turn() -> None:
    flags = turn_flags({"dead_air": ["Turn 2: 3.1s of silence before the reply"],
                        "monologues": ["Turn 2: reply is 10.0s (25 words), max 9s"],
                        "number_mishearings": ["Turn 1: caller said 'do' (2), STT heard 'du'"]})
    assert [f["kind"] for f in flags["2"]] == ["dead_air", "monologues"]
    assert flags["1"][0]["text"].startswith("caller said")
    assert turn_flags(None) == {}


def test_join_lists_cases_in_plain_english() -> None:
    assert _join(["S2"]) == "S2" and _join(["S2", "S4", "S5"]) == "S2, S4 and S5"


@pytest.mark.skipif(not shutil.which("ffmpeg"), reason="ffmpeg not installed")
def test_to_mp3_writes_a_small_mono_file(tmp_path: Path) -> None:
    wav = tmp_path / "call.wav"
    Sine(440).to_audio_segment(duration=2000).set_channels(2).export(wav, format="wav")
    mp3 = tmp_path / "out" / "Q1.mp3"
    to_mp3(wav, mp3)
    assert mp3.exists() and 0 < mp3.stat().st_size < wav.stat().st_size
