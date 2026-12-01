"""Generate caller audio for every test case with Piper's caller voice.

Writes cases/audio/<case_id>/turn_<n>.wav (n starts at 1).
Existing files are never overwritten, so your own recordings are safe.

Usage:
    python scripts/make_caller_audio.py            # all cases
    python scripts/make_caller_audio.py Q2 L2      # only these cases
"""

from __future__ import annotations

import argparse
import sys
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:  # allow `python scripts/make_caller_audio.py`
    sys.path.insert(0, str(ROOT))

from pydub import AudioSegment  # noqa: E402
from pydub.generators import WhiteNoise  # noqa: E402

from agent import tts  # noqa: E402
from agent.config import load_config, resolve  # noqa: E402
from cases.schema import Case, load_cases  # noqa: E402


@dataclass
class CaseResult:
    case_id: str
    turns: int
    made: int = 0
    kept: int = 0
    seconds: float = 0.0
    noise: bool = False
    pause_ms: int = 0


def add_pause(speech: AudioSegment, pause_ms: int) -> AudioSegment:
    """Prepend silence, as if the caller paused before speaking."""
    if pause_ms <= 0:
        return speech
    return AudioSegment.silent(duration=pause_ms, frame_rate=speech.frame_rate) + speech


def add_noise(speech: AudioSegment, snr_db: float) -> AudioSegment:
    """Overlay soft, muffled white noise snr_db below the speech level."""
    noise = WhiteNoise(sample_rate=speech.frame_rate, bit_depth=speech.sample_width * 8)
    noise_seg = noise.to_audio_segment(duration=len(speech), volume=speech.dBFS - snr_db)
    noise_seg = noise_seg.low_pass_filter(1500).set_channels(speech.channels)
    return speech.overlay(noise_seg)


def make_turn(
    text: str, out_path: Path, noise: bool, pause_ms: int, snr_db: float, voice: str = "caller"
) -> None:
    """Speak one caller turn, then add pause/noise. Writes atomically."""
    tmp_path = out_path.with_name(out_path.stem + ".tmp.wav")
    tts.speak(text, tmp_path, voice=voice)
    if noise or pause_ms:
        audio = add_pause(AudioSegment.from_wav(tmp_path), pause_ms)
        if noise:
            audio = add_noise(audio, snr_db)  # after the pause, so the silence is noisy too
        audio.export(tmp_path, format="wav")
    tmp_path.replace(out_path)


def make_case(case: Case, audio_dir: Path, snr_db: float) -> CaseResult:
    case_dir = audio_dir / case.id
    case_dir.mkdir(parents=True, exist_ok=True)
    result = CaseResult(case.id, len(case.caller_turns), noise=case.noise, pause_ms=case.pause_ms)

    for n, turn in enumerate(case.caller_turns, start=1):
        path = case_dir / f"turn_{n}.wav"
        if path.exists():
            result.kept += 1
        else:
            # Hindi/Hinglish: Devanagari caller_text (Piper's Hindi voice mispronounces Roman
            # script). English: the Roman text with an English voice (the Hindi voice reading
            # English in Devanagari was often unintelligible).
            if case.language == "en":
                make_turn(turn.caller_text_roman, path, case.noise, case.pause_ms, snr_db, "caller_en")
            else:
                make_turn(turn.caller_text, path, case.noise, case.pause_ms, snr_db)
            result.made += 1
        result.seconds += tts.wav_duration_ms(path) / 1000
    return result


def print_summary(results: list[CaseResult]) -> None:
    from rich.console import Console
    from rich.table import Table

    table = Table(title="Caller audio")
    for col in ("Case", "Turns", "Generated", "Kept (existing)", "Audio (s)", "Noise", "Pause"):
        table.add_column(col, justify="left" if col == "Case" else "right")
    for r in results:
        table.add_row(
            r.case_id, str(r.turns), str(r.made), str(r.kept), f"{r.seconds:.1f}",
            "yes" if r.noise else "", f"{r.pause_ms} ms" if r.pause_ms else "",
        )
    table.add_row(
        "TOTAL", str(sum(r.turns for r in results)), str(sum(r.made for r in results)),
        str(sum(r.kept for r in results)), f"{sum(r.seconds for r in results):.1f}", "", "",
        style="bold",
    )
    Console().print(table)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("case_ids", nargs="*", help="only these case ids (default: all)")
    args = parser.parse_args()

    cfg = load_config()
    audio_dir = resolve(cfg["paths"]["audio_dir"])
    snr_db = cfg["tts"].get("noise_snr_db", 20)

    cases = load_cases()
    if args.case_ids:
        unknown = set(args.case_ids) - {c.id for c in cases}
        if unknown:
            parser.error(f"unknown case ids: {sorted(unknown)}")
        cases = [c for c in cases if c.id in args.case_ids]

    results = []
    for case in cases:
        print(f"{case.id}: {case.title}")
        results.append(make_case(case, audio_dir, snr_db))
    print_summary(results)
    return 0


if __name__ == "__main__":
    sys.exit(main())
