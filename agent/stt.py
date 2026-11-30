"""Speech-to-text with faster-whisper (local, free)."""

from __future__ import annotations

import time
from functools import lru_cache
from pathlib import Path
from typing import Any

from agent.config import load_config


@lru_cache(maxsize=1)
def _model() -> Any:
    """Load the Whisper model once (downloads on first use)."""
    from faster_whisper import WhisperModel

    cfg = load_config()["stt"]
    return WhisperModel(
        cfg["model_size"],
        device=cfg.get("device", "cpu"),
        compute_type=cfg.get("compute_type", "int8"),
    )


def transcribe(wav_path: str | Path) -> dict[str, Any]:
    """Transcribe a wav file. Returns {'text', 'latency_ms'}.

    latency_ms covers transcription only, not the one-time model load.
    """
    model = _model()
    language = load_config()["stt"].get("language")

    start = time.perf_counter()
    segments, _info = model.transcribe(str(wav_path), language=language)
    text = " ".join(seg.text.strip() for seg in segments)  # generator: work happens here
    latency_ms = round((time.perf_counter() - start) * 1000)

    return {"text": text.strip(), "latency_ms": latency_ms}
