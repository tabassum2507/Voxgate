import json
from pathlib import Path

import pytest

pytest.importorskip("pydub")
from pydub import AudioSegment  # noqa: E402
from pydub.generators import Sine  # noqa: E402

from evaluators import audio_checks  # noqa: E402

GATE = {
    "latency": {
        "response_delay": {"median_ms_max": 2500, "p90_ms_max": 3500},
        "dead_air_seconds": 2.0,
        "dead_air_max_per_call": 1,
        "monologue_seconds_max": 8,
    },
    "hearing": {"fail_on_number_mishearing": True},
}


def _wav(path: Path, ms: int, pause_ms: int = 0) -> str:
    tone = Sine(440, sample_rate=22050).to_audio_segment(duration=ms // 2, volume=-20).set_channels(1)
    audio = tone + AudioSegment.silent(duration=pause_ms, frame_rate=22050) + tone
    audio.export(path, format="wav")
    return str(path)


def _turn(n: int, tmp: Path, script: str, heard: str, delay: int, audio_ms: int, pause_ms: int = 0) -> dict:
    return {
        "turn": n, "caller_script": script, "heard_text": heard, "reply_text": "ठीक है",
        "reply_wav": _wav(tmp / f"agent_{n}.wav", audio_ms, pause_ms),
        "response_delay_ms": delay, "reply_audio_ms": audio_ms + pause_ms,
    }


def test_check_call_flags_each_problem(tmp_path: Path) -> None:
    turns = [
        _turn(0, tmp_path, None, "", 3000, 11000),  # opening: not scored
        _turn(1, tmp_path, "नोटिस तीस दिन", "नोटिस 30 दिन", 1500, 3000),  # fine: 30 == तीस
        _turn(2, tmp_path, "सैलरी पच्चीस हज़ार", "सैलरी पचीज हजार", 2600, 3000),  # number misheard
        _turn(3, tmp_path, "हाँ", "हां", 1800, 9000),  # monologue
        _turn(4, tmp_path, "ठीक है", "ठीक है", 1000, 3000, pause_ms=2500),  # pause inside reply
    ]
    call = tmp_path / "call.json"
    call.write_text(json.dumps({"case": {"id": "X1", "language": "hinglish"}, "turns": turns}), encoding="utf-8")

    r = audio_checks.check_call(call, GATE)

    assert r["turns"] == 4 and r["median_delay_ms"] == 1650
    assert len(r["dead_air"]) == 2  # 2.6s before turn 2, 2.5s pause inside turn 4
    assert len(r["monologues"]) == 1 and "(2 words)" in r["monologues"][0]
    assert not r["latency_passed"] and r["latency_score"] == 100 - 10 * 3
    # the misheard number is a HEARING failure and is not among the latency reasons
    assert r["number_mishearings"] == ["Turn 2: caller said 'पच्चीस हज़ार' (25000), STT heard 'पचीज हजार'"]
    assert not r["hearing_passed"] and r["hearing_reasons"] == r["number_mishearings"]
    assert not any("caller said" in x for x in r["latency_reasons"])
    assert r["turn_wer"][0] == 0.0
    assert (tmp_path / "audio_checks.json").exists()


def test_wer_uses_roman_script_and_lexicon() -> None:
    english = {"caller_script": "Four years of experience.", "caller_script_roman": "Four years of experience.",
               "heard_text": "4 years of experience"}
    assert audio_checks.turn_wer(english) == 0.0
    hinglish = {"caller_script": "हाँ जी, मेरा दो साल का एक्सपीरियंस है, नोटिस तीस दिन का है।",
                "caller_script_roman": "Haan ji, mera 2 saal ka experience hai, notice 30 din ka hai.",
                "heard_text": "हाँ जी, मेरा दो साल का experience है, notice 30 दिन का है."}
    assert audio_checks.turn_wer(hinglish) == 0.0
