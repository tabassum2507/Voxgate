"""Label each call in a run by hand: did it pass? Saves runs/<run_id>/human_labels.csv.

For every call it shows the case, what a good agent should and must not do, the
transcript (what the caller really said and what STT heard) and the path to
call.wav, then asks: pass? (y/n), plus an optional note.

Labels are saved after every answer, so you can quit any time and resume later;
calls already labelled are skipped (use --redo to label them again).

Usage:
    python scripts/label_calls.py --run latest:v1_good
    python scripts/label_calls.py --run 20261201_114600_v1_good --cases S1,S2
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:  # allow `python scripts/label_calls.py`
    sys.path.insert(0, str(ROOT))

from agent.config import load_config, resolve  # noqa: E402
from voxgate.run_ids import resolve_run_id  # noqa: E402

FIELDS = ["run_id", "case_id", "category", "human_pass", "note", "labeled_at"]
LABELS_FILE = "human_labels.csv"


def load_labels(run_dir: Path) -> dict[str, dict[str, str]]:
    """Existing labels by case_id (the last label wins if a case was relabelled)."""
    path = run_dir / LABELS_FILE
    if not path.exists():
        return {}
    with open(path, encoding="utf-8", newline="") as f:
        return {row["case_id"]: row for row in csv.DictReader(f)}


def save_label(run_dir: Path, row: dict[str, Any]) -> None:
    """Append one label (and the header if the file is new)."""
    path = run_dir / LABELS_FILE
    new = not path.exists()
    with open(path, "a", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=FIELDS)
        if new:
            writer.writeheader()
        writer.writerow(row)


def format_call(call: dict[str, Any], call_wav: Path) -> str:
    case = call["case"]
    lines = [
        f"{case['id']} [{case['category']}] {case['title']}  ({case['language']})",
        "Expected:  " + " | ".join(case["expected"]),
        "Must not:  " + " | ".join(case["must_not"]),
        "",
    ]
    for t in call["turns"]:
        if t["turn"] > 0:
            lines.append(f"  [{t['turn']}] Caller said : {t['caller_script']}")
            if t["heard_text"] != t["caller_script"]:
                lines.append(f"      STT heard  : {t['heard_text']}")
        lines.append(f"  [{t['turn']}] Priya       : {t['reply_text']}")
        lines.append(f"      ({t['response_delay_ms']} ms delay, {t['reply_audio_ms'] / 1000:.1f}s reply)")
    error = call.get("summary", {}).get("error")
    if error:
        lines.append(f"  !! call stopped early: {error}")
    lines += ["", f"Listen: {call_wav}"]
    return "\n".join(lines)


def ask_label(ask: Callable[[str], str], call_wav: Path) -> tuple[str, str] | None:
    """Returns (human_pass '1'/'0', note), or None to skip. 'q' raises KeyboardInterrupt."""
    while True:
        answer = ask("Did this call pass? [y/n, p=play, s=skip, q=quit] ").strip().lower()
        if answer == "p":
            _play(call_wav)
        elif answer in ("y", "n"):
            note = ask("Note (optional, Enter to skip): ").strip()
            return ("1" if answer == "y" else "0"), note
        elif answer == "s":
            return None
        elif answer == "q":
            raise KeyboardInterrupt


def _play(path: Path) -> None:
    """Open the wav in the default player (Windows); elsewhere just print the path."""
    if hasattr(os, "startfile"):
        os.startfile(path)  # type: ignore[attr-defined]
    else:
        print(f"Open this file in an audio player: {path}")


def label_run(
    run_id: str,
    case_ids: list[str] | None = None,
    redo: bool = False,
    ask: Callable[[str], str] = input,
    runs_dir: Path | None = None,
) -> int:
    """Label calls interactively. Returns how many labels were saved."""
    run_dir = (runs_dir or resolve(load_config()["paths"]["runs_dir"])) / run_id
    calls = sorted(run_dir.glob("*/call.json"))
    if case_ids:
        calls = [c for c in calls if c.parent.name in case_ids]
    done = {} if redo else load_labels(run_dir)
    todo = [c for c in calls if c.parent.name not in done]
    print(f"Run {run_id}: {len(calls)} calls, {len(calls) - len(todo)} already labelled, {len(todo)} to go.\n")

    saved = 0
    try:
        for i, path in enumerate(todo, start=1):
            call = json.loads(path.read_text(encoding="utf-8"))
            print("=" * 80)
            print(f"({i}/{len(todo)}) " + format_call(call, path.with_name("call.wav")))
            label = ask_label(ask, path.with_name("call.wav"))
            if label is None:
                continue
            save_label(run_dir, {
                "run_id": run_id, "case_id": call["case"]["id"], "category": call["case"]["category"],
                "human_pass": label[0], "note": label[1],
                "labeled_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            })
            saved += 1
    except (KeyboardInterrupt, EOFError):
        print("\nStopped. Labels so far are saved; run again to continue.")
    print(f"Saved {saved} labels to {run_dir / LABELS_FILE}")
    return saved


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--run", required=True, help="run id, or latest / latest:<agent_version>")
    parser.add_argument("--cases", help="comma-separated case ids (default: all)")
    parser.add_argument("--redo", action="store_true", help="label calls again even if already labelled")
    args = parser.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")  # Devanagari in the Windows console
    case_ids = [c.strip() for c in args.cases.split(",")] if args.cases else None
    label_run(resolve_run_id(args.run), case_ids, args.redo)


if __name__ == "__main__":
    main()
