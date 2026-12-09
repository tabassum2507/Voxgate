"""Dump the API's data to dashboard/public/data/ so the dashboard works without a backend.

Writes (same JSON as the API, with audio URLs pointing at the copied files):
  data/runs.json                       GET /runs
  data/runs/<run_id>.json              GET /runs/{run_id}
  data/calls/<run_id>/<case_id>.json   GET /runs/{run_id}/calls/{case_id}
  data/reports/<run_id>.md             the run's report.md (Download release report)
  data/findings/<run_id>.json          GET /runs/{run_id}/finding
  data/compare/<a>__<b>.json           GET /compare?a=&b=  (every pair of exported runs)
  data/index.json                      which runs and comparisons were exported
  data/catalog.json                    GET /catalog (read-only: edits_allowed false)

By default it exports the latest finished run of each agent version. --all exports
every run; --runs picks runs.

Audio: calls point at public/audio/<run_id>/<case_id>.mp3, written for FAILED calls
only by scripts/export_audio.py (run it first); other calls get audio_url null and
the dashboard hides the player. --wav also copies every full call.wav (~60 MB a run).

Usage:
    python scripts/export_static.py
    python scripts/export_static.py --runs latest:v1_good,latest:v2_broken
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
from itertools import permutations
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:  # allow `python scripts/export_static.py`
    sys.path.insert(0, str(ROOT))

from agent.config import load_config, resolve  # noqa: E402
from api import data  # noqa: E402
from voxgate.run_ids import resolve_run_id  # noqa: E402

DEFAULT_OUT = ROOT / "dashboard" / "public" / "data"


PUBLIC = ROOT / "dashboard" / "public"


def static_audio_url(run_id: str, case_id: str) -> str | None:
    """The compressed mp3 from scripts/export_audio.py, or None if there is none."""
    mp3 = PUBLIC / "audio" / run_id / f"{case_id}.mp3"
    return f"/audio/{run_id}/{case_id}.mp3" if mp3.exists() else None


def wav_audio_url(run_id: str, case_id: str) -> str:
    return f"/data/audio/{run_id}/{case_id}.wav"  # public/data is served at /data (--wav)


def pick_runs(runs: list[dict[str, Any]], spec: str | None, export_all: bool, runs_dir: Path) -> list[str]:
    finished = [r for r in runs if r.get("finished_at")]
    if spec:
        return [resolve_run_id(s.strip(), runs_dir) for s in spec.split(",") if s.strip()]
    if export_all:
        return [r["run_id"] for r in finished]
    latest: dict[str, str] = {}
    for r in finished:  # newest first, so the first one per version wins
        latest.setdefault(r["agent_version"], r["run_id"])
    return list(latest.values())


def export(out: Path, run_ids: list[str] | None = None, export_all: bool = False,
           audio: bool = False, runs_dir: Path | None = None) -> dict[str, Any]:
    runs_dir = runs_dir or resolve(load_config()["paths"]["runs_dir"])
    runs = data.list_runs(runs_dir)
    chosen = pick_runs(runs, ",".join(run_ids) if run_ids else None, export_all, runs_dir)

    if out.exists():
        shutil.rmtree(out)  # only ever our own generated folder
    _write(out / "runs.json", [r for r in runs if r["run_id"] in chosen])

    wavs = 0
    audio_url = wav_audio_url if audio else static_audio_url
    for run_id in chosen:
        detail = data.run_detail(runs_dir, run_id, audio_url)
        report = runs_dir / run_id / "report.md"
        if report.exists():
            (out / "reports").mkdir(parents=True, exist_ok=True)
            shutil.copyfile(report, out / "reports" / f"{run_id}.md")
        _write(out / "runs" / f"{run_id}.json", detail)
        _write(out / "findings" / f"{run_id}.json", data.finding(runs_dir, run_id))
        for call in detail["calls"]:
            case_id = call["case_id"]
            _write(out / "calls" / run_id / f"{case_id}.json",
                   data.call_detail(runs_dir, run_id, case_id, audio_url))
            src = runs_dir / run_id / case_id / "call.wav"
            if audio and src.exists():
                dst = out / "audio" / run_id / f"{case_id}.wav"
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(src, dst)
                wavs += 1

    pairs = []
    for a, b in permutations(chosen, 2):
        try:
            _write(out / "compare" / f"{a}__{b}.json", data.compare(runs_dir, a, b))
            pairs.append({"a": a, "b": b, "file": f"compare/{a}__{b}.json"})
        except data.NotFound:
            pass
    _write(out / "catalog.json", data.catalog(edits_allowed=False))
    index = {"runs": chosen, "compare": pairs, "audio": audio, "wav_files": wavs}
    _write(out / "index.json", index)
    return index


def _write(path: Path, obj: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=1), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--runs", help="comma-separated run ids (latest:<version> works)")
    parser.add_argument("--all", action="store_true", help="export every finished run")
    parser.add_argument("--wav", action="store_true", help="also copy every full call.wav (large)")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="output folder")
    args = parser.parse_args()
    run_ids = args.runs.split(",") if args.runs else None
    index = export(args.out, run_ids, args.all, audio=args.wav)
    size = sum(f.stat().st_size for f in args.out.rglob("*") if f.is_file()) / 1e6
    print(f"Exported {len(index['runs'])} runs ({', '.join(index['runs'])}), {index['wav_files']} wav files, "
          f"{len(index['compare'])} comparisons: {size:.1f} MB in {args.out}")


if __name__ == "__main__":
    main()
