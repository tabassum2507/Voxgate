"""Evaluate every recorded run: score -> release decision -> finding -> dashboard data.

For each active run (folders directly in runs/, not runs/_old):
  1. evaluators.score_run   audio checks, LLM judge (only calls without a current
                            verdict are judged; saved verdicts are reused), dimensions,
                            root cause + suggested fix
  2. gate.gate              SHIP / REVIEW / BLOCK / INCOMPLETE, writes report.md
  3. scripts/finding.py     the "transcript judge missed it" finding (finding.md)
then scripts/export_audio.py (mp3 of failed calls) and scripts/export_static.py write
dashboard/public/ (the read-only site).

It never records new calls (that is `voxgate run --agent <version>`), so the agent's
token budget is not touched; only the judge is called, and only where needed.
Judge explanations are produced HERE, at eval time: the dashboard only reads them.

Usage:  python scripts/eval_all.py [--runs id1,id2] [--fresh] [--no-export]
        (or from dashboard/: npm run eval)
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:  # allow `python scripts/eval_all.py`
    sys.path.insert(0, str(ROOT))

from agent.config import load_config, resolve  # noqa: E402
from evaluators.score_run import score_run  # noqa: E402
from gate.gate import decide  # noqa: E402
from voxgate.run_ids import active_runs, resolve_run_id  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--runs", help="comma-separated run ids (default: every active run)")
    parser.add_argument("--fresh", action="store_true", help="judge every call again")
    parser.add_argument("--no-export", action="store_true", help="skip writing dashboard/public/data")
    args = parser.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    runs_dir = resolve(load_config()["paths"]["runs_dir"])
    run_ids = ([resolve_run_id(r.strip(), runs_dir) for r in args.runs.split(",")] if args.runs
               else [r["run_id"] for r in reversed(active_runs(runs_dir))])  # oldest first
    if not run_ids:
        print("No runs yet. Record one with: voxgate run --agent v1_good")
        return 1

    for run_id in run_ids:
        print(f"\n=== {run_id} ===")
        score_run(run_id, runs_dir, fresh=args.fresh)
        try:
            result = decide(run_id, runs_dir=runs_dir)
            print(f"Decision: {result['decision_label']}")
        except FileNotFoundError as e:
            print(f"No decision: {e}")
        _finding(run_id)

    if not args.no_export:
        import shutil

        from scripts.export_audio import export_audio
        from scripts.export_static import DEFAULT_OUT, export

        if shutil.which("ffmpeg"):  # mp3s of failed calls first: export points the player at them
            export_audio(run_ids)
        else:
            print("ffmpeg not found: no call audio for the dashboard (winget install Gyan.FFmpeg)")
        index = export(DEFAULT_OUT, run_ids, runs_dir=runs_dir)
        print(f"\nDashboard data: {len(index['runs'])} runs exported to {DEFAULT_OUT}")
    return 0


def _finding(run_id: str) -> None:
    import subprocess

    done = subprocess.run([sys.executable, str(ROOT / "scripts" / "finding.py"), "--run", run_id],
                          cwd=ROOT, capture_output=True, text=True, encoding="utf-8")
    print("Finding: " + ("written" if done.returncode == 0 else (done.stderr or done.stdout).strip()[-300:]))


if __name__ == "__main__":
    sys.exit(main())
