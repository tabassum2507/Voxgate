"""Round trip: Piper speaks a sentence, faster-whisper transcribes it back."""

from pathlib import Path

import pytest

from agent.config import load_config, resolve

VOICES_MISSING = not all(
    resolve(load_config()["tts"][f"{v}_voice"]).exists() for v in ("agent", "caller")
)


@pytest.mark.skipif(VOICES_MISSING, reason="run scripts/download_voices.py first")
@pytest.mark.parametrize("voice", ["agent", "caller"])
def test_speak_then_transcribe(voice: str, tmp_path: Path) -> None:
    from agent.stt import transcribe
    from agent.tts import speak

    sentence = "नमस्ते, मैं नोवासर्व से प्रिया बोल रही हूँ। आपका कितने साल का अनुभव है?"
    wav = tmp_path / f"{voice}.wav"

    spoken = speak(sentence, wav, voice=voice)
    heard = transcribe(wav)

    print(f"\n[{voice}] said : {sentence}")
    print(f"[{voice}] heard: {heard['text']}")
    print(f"[{voice}] audio {spoken['duration_ms']} ms | tts {spoken['latency_ms']} ms | stt {heard['latency_ms']} ms")

    assert spoken["duration_ms"] > 500
    assert heard["text"]
