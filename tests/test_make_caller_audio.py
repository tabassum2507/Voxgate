from pathlib import Path

import pytest

pydub = pytest.importorskip("pydub")
from pydub.generators import Sine  # noqa: E402

from agent import tts  # noqa: E402
from cases.schema import CallerTurn, Case  # noqa: E402
from scripts import make_caller_audio as mca  # noqa: E402


def _tone(ms: int = 1000) -> "pydub.AudioSegment":
    return Sine(440, sample_rate=22050).to_audio_segment(duration=ms, volume=-20).set_channels(1)


def test_add_pause_and_noise_keep_lengths() -> None:
    speech = _tone(1000)
    assert len(mca.add_pause(speech, 500)) == 1500
    noisy = mca.add_noise(speech, snr_db=20)
    assert len(noisy) == len(speech)
    assert noisy.raw_data != speech.raw_data


def test_existing_recordings_are_never_overwritten(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    def fake_speak(text, out_path, voice):  # type: ignore[no-untyped-def]
        _tone(800).export(out_path, format="wav")
        return {"duration_ms": 800, "latency_ms": 1}

    monkeypatch.setattr(tts, "speak", fake_speak)
    turns = [CallerTurn("एक", "ek"), CallerTurn("दो", "do")]
    case = Case("T1", "quality", "t", "hinglish", turns, ["x"], ["y"], noise=True)

    mine = tmp_path / "T1" / "turn_1.wav"
    mine.parent.mkdir(parents=True)
    _tone(3000).export(mine, format="wav")
    before = mine.read_bytes()

    result = mca.make_case(case, tmp_path, snr_db=20)

    assert (result.made, result.kept) == (1, 1)
    assert mine.read_bytes() == before
    assert (tmp_path / "T1" / "turn_2.wav").exists()
    assert not list((tmp_path / "T1").glob("*.tmp.wav"))
