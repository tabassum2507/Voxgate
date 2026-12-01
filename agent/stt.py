"""Speech-to-text: Groq Whisper (default) with local faster-whisper as fallback."""

from __future__ import annotations

import io
import os
import sys
import time
from functools import lru_cache
from pathlib import Path
from typing import Any

import numpy as np

from agent.config import ROOT, load_config

SAMPLE_RATE = 16_000  # Whisper models expect 16 kHz input

# Local faster-whisper (base) often writes Hindi speech in Urdu script even with
# language="hi"; a short Devanagari prompt steers the script. It is NOT sent to Groq:
# large-v3-turbo writes Devanagari without it, and with it Whisper sometimes echoed
# the prompt in place of what the caller said.
SCRIPT_PROMPTS = {"hi": "नमस्ते, यह हिंदी में बातचीत है।"}


class SttBusyError(Exception):
    """The remote STT provider failed in a way worth falling back from."""


def transcribe(wav_path: str | Path, language: str | None = None) -> dict[str, Any]:
    """Transcribe a wav file. language overrides stt.language from config (e.g. "en").

    Returns {'text', 'latency_ms', 'provider_used', 'language'}.
    latency_ms covers the transcription call only, not file loading/encoding,
    model loading, or a failed attempt before a fallback.
    """
    cfg = {**load_config()["stt"]}
    if language:
        cfg["language"] = language
    audio = _load_segment(wav_path)

    if cfg.get("provider", "local") == "groq":
        try:
            return _transcribe_groq(audio, cfg)
        except SttBusyError as e:
            if cfg.get("fallback") != "local":
                raise
            print(f"[stt] groq failed ({e}) -> falling back to local whisper", file=sys.stderr)
    return _transcribe_local(audio, cfg)


# ------------------------------------------------------------------ audio
def _load_segment(wav_path: str | Path) -> Any:
    """Load a wav with pydub as mono 16 kHz (never via PyAV, which breaks with av 19.x)."""
    from pydub import AudioSegment

    return AudioSegment.from_wav(str(wav_path)).set_channels(1).set_frame_rate(SAMPLE_RATE)


def load_audio(wav_path: str | Path) -> np.ndarray:
    """Mono 16 kHz float32 samples in [-1, 1], the format local Whisper expects."""
    return _to_float32(_load_segment(wav_path))


def _to_float32(audio: Any) -> np.ndarray:
    samples = np.array(audio.get_array_of_samples(), dtype=np.float32)
    return samples / float(1 << (8 * audio.sample_width - 1))


# ------------------------------------------------------------------- groq
def _transcribe_groq(audio: Any, cfg: dict[str, Any]) -> dict[str, Any]:
    import groq

    buf = io.BytesIO()
    audio.export(buf, format="wav")
    language = cfg["language"]
    client = _groq_client()

    start = time.perf_counter()
    try:
        resp = client.audio.transcriptions.create(
            file=("audio.wav", buf.getvalue()),
            model=cfg["model"],
            language=language,
            temperature=0.0,
            timeout=cfg.get("timeout_seconds", 10),
        )
    except groq.APITimeoutError as e:
        raise SttBusyError("timeout") from e
    except groq.APIConnectionError as e:
        raise SttBusyError("connection") from e
    except groq.APIStatusError as e:
        if e.status_code == 429 or e.status_code >= 500:
            raise SttBusyError(str(e.status_code)) from e
        raise
    latency_ms = round((time.perf_counter() - start) * 1000)

    print(f"[stt] provider=groq model={cfg['model']} language={language}")
    return {
        "text": (resp.text or "").strip(),
        "latency_ms": latency_ms,
        "provider_used": "groq",
        "language": language,
    }


@lru_cache(maxsize=1)
def _groq_client() -> Any:
    import groq
    from dotenv import load_dotenv

    load_dotenv(ROOT / ".env")
    key = os.getenv("GROQ_API_KEY")
    if not key:
        raise SttBusyError("GROQ_API_KEY is not set in .env")
    return groq.Groq(api_key=key, max_retries=0)  # no SDK retries; we fall back instead


# ------------------------------------------------------------------ local
@lru_cache(maxsize=1)
def _local_model() -> Any:
    """Load the local Whisper model once (downloads on first use)."""
    from faster_whisper import WhisperModel

    cfg = load_config()["stt"]
    return WhisperModel(
        cfg.get("local_model_size", "base"),
        device=cfg.get("device", "cpu"),
        compute_type=cfg.get("compute_type", "int8"),
    )


def _transcribe_local(audio: Any, cfg: dict[str, Any]) -> dict[str, Any]:
    model = _local_model()
    samples = _to_float32(audio)
    language = cfg["language"]

    start = time.perf_counter()
    segments, info = model.transcribe(
        samples, language=language, initial_prompt=SCRIPT_PROMPTS.get(language)
    )
    text = " ".join(seg.text.strip() for seg in segments)  # generator: work happens here
    latency_ms = round((time.perf_counter() - start) * 1000)

    print(f"[stt] provider=local language={info.language} (p={info.language_probability:.2f})")
    return {
        "text": text.strip(),
        "latency_ms": latency_ms,
        "provider_used": "local",
        "language": info.language,
    }
