"""Compress the call audio of FAILED calls for the dashboard's player.

For every exported run (or --runs), converts runs/<run>/<case>/call.wav to mono MP3
(32 kbps) in dashboard/public/audio/<run>/<case>.mp3, only for calls that failed a
check or were not passed by the full judge. Passing calls get no file; the player
hides itself when a file is missing. Needs ffmpeg on PATH
(Windows: `winget install Gyan.FFmpeg`, then open a new terminal).

Usage:
    python scripts/export_audio.py                     # latest run of each agent version
    python scripts/export_audio.py --runs 20261201_202540_v2_broken
"""

from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:  # allow `python scripts/export_audio.py`
    sys.path.insert(0, str(ROOT))

from agent.config import load_config, resolve  # noqa: E402
from api import data  # noqa: E402
from scripts.export_static import pick_runs  # noqa: E402

AUDIO_OUT = ROOT / "dashboard" / "public" / "audio"
BITRATE = "32k"  # mono speech; ~48k barely sounds different and ~1.5x the size


def failed_cases(runs_dir: Path, run_id: str) -> list[str]:
    detail = data.run_detail(runs_dir, run_id, lambda r, c: None)
    return [c["case_id"] for c in detail["calls"] if c.get("failure_severity")]


def to_mp3(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-i", str(src), "-ac", "1", "-codec:a", "libmp3lame",
         "-b:a", BITRATE, str(dst)],
        check=True,
    )


def export_audio(run_ids: list[str] | None = None, out: Path = AUDIO_OUT) -> dict[str, int]:
    if not shutil.which("ffmpeg"):
        raise SystemExit("ffmpeg not found. On Windows: winget install Gyan.FFmpeg (then open a new terminal).")
    runs_dir = resolve(load_config()["paths"]["runs_dir"])
    chosen = pick_runs(data.list_runs(runs_dir), ",".join(run_ids) if run_ids else None, False, runs_dir)
    if out.exists():
        shutil.rmtree(out)  # only ever our own generated folder
    counts = {}
    for run_id in chosen:
        n = 0
        for case_id in failed_cases(runs_dir, run_id):
            src = runs_dir / run_id / case_id / "call.wav"
            if src.exists():
                to_mp3(src, out / run_id / f"{case_id}.mp3")
                n += 1
        counts[run_id] = n
    return counts


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--runs", help="comma-separated run ids (latest:<version> works)")
    args = parser.parse_args()
    counts = export_audio(args.runs.split(",") if args.runs else None)
    size = sum(f.stat().st_size for f in AUDIO_OUT.rglob("*.mp3")) / 1e6
    for run_id, n in counts.items():
        print(f"{run_id}: {n} failed calls")
    print(f"Total: {sum(counts.values())} mp3 files, {size:.1f} MB in {AUDIO_OUT}")


if __name__ == "__main__":
    main()
