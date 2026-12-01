"""Text-to-speech with Piper (local, free). Agent and callers use different voices."""

from __future__ import annotations

import time
import wave
from functools import lru_cache
from pathlib import Path
from typing import Any, Literal

from agent.config import load_config, resolve

Voice = Literal["agent", "caller", "caller_en"]


@lru_cache(maxsize=3)
def _voice(voice: Voice) -> Any:
    """Load a Piper voice once. Its .onnx.json config must sit next to the .onnx."""
    from piper import PiperVoice

    model_path = resolve(load_config()["tts"][f"{voice}_voice"])
    if not model_path.exists():
        raise FileNotFoundError(
            f"Piper voice not found: {model_path}. Run: python scripts/download_voices.py"
        )
    return PiperVoice.load(str(model_path))


def speak(text: str, out_path: str | Path, voice: Voice = "agent") -> dict[str, Any]:
    """Synthesize text to a wav file. Returns {'duration_ms', 'latency_ms'}."""
    piper_voice = _voice(voice)
    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    start = time.perf_counter()
    with wave.open(str(out_path), "wb") as wav_file:
        if hasattr(piper_voice, "synthesize_wav"):  # piper-tts >= 1.3
            piper_voice.synthesize_wav(text, wav_file)
        else:  # older piper-tts
            piper_voice.synthesize(text, wav_file)
    latency_ms = round((time.perf_counter() - start) * 1000)

    return {"duration_ms": wav_duration_ms(out_path), "latency_ms": latency_ms}


def wav_duration_ms(path: str | Path) -> int:
    with wave.open(str(path), "rb") as wav_file:
        return round(wav_file.getnframes() / wav_file.getframerate() * 1000)
