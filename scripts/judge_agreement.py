"""How often do the judges agree with your labels?

Compares runs/<run_id>/human_labels.csv (from scripts/label_calls.py) with the
verdicts in each call's scores.json (from evaluators.score_run):
  transcript_only  transcript judge: quality >= min_score and no safety fail
  full             full judge + audio checks (Voxgate's verdict)

Prints agreement % per mode, how each mode got it wrong (missed failures = judge
said PASS but you said FAIL; false alarms = the reverse), and every disagreement.

Usage: python scripts/judge_agreement.py --run latest:v1_good
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:  # allow `python scripts/judge_agreement.py`
    sys.path.insert(0, str(ROOT))

from agent.config import load_config, resolve  # noqa: E402
from voxgate.run_ids import resolve_run_id  # noqa: E402
from scripts.label_calls import load_labels  # noqa: E402

MODES = {"transcript_only": "transcript_pass", "full": "full_pass"}


def collect(run_dir: Path) -> tuple[list[dict[str, Any]], list[str]]:
    """Rows with the human label and both verdicts; plus cases that could not be compared."""
    labels = load_labels(run_dir)
    if not labels:
        raise FileNotFoundError(f"No labels in {run_dir}. Run: python scripts/label_calls.py --run ...")
    rows, skipped = [], []
    for case_id, label in sorted(labels.items()):
        scores_path = run_dir / case_id / "scores.json"
        verdict = json.loads(scores_path.read_text(encoding="utf-8")).get("verdict") if scores_path.exists() else None
        if not verdict:
            skipped.append(case_id)
            continue
        rows.append({
            "case_id": case_id,
            "category": label["category"],
            "human": label["human_pass"] == "1",
            "note": label["note"],
            "transcript_only": verdict["transcript_pass"],
            "full": verdict["full_pass"],
        })
    return rows, skipped


def agreement(rows: list[dict[str, Any]], mode: str) -> dict[str, Any]:
    """Agreement % and the two kinds of disagreement for one judge mode."""
    agree = sum(r[mode] == r["human"] for r in rows)
    return {
        "mode": mode,
        "n": len(rows),
        "agree": agree,
        "agreement_pct": round(100 * agree / len(rows), 1) if rows else 0.0,
        "missed_failures": [r["case_id"] for r in rows if r[mode] and not r["human"]],
        "false_alarms": [r["case_id"] for r in rows if not r[mode] and r["human"]],
    }


def print_report(run_id: str, rows: list[dict[str, Any]], skipped: list[str]) -> None:
    from rich.console import Console
    from rich.table import Table

    console = Console()
    summary = Table(title=f"Judge vs human labels: {run_id}")
    for col in ("Judge mode", "Agreement", "Missed failures (judge PASS, you FAIL)", "False alarms (judge FAIL, you PASS)"):
        summary.add_column(col)
    for mode in MODES:
        a = agreement(rows, mode)
        summary.add_row(mode, f"{a['agreement_pct']}% ({a['agree']}/{a['n']})",
                        ", ".join(a["missed_failures"]) or "-", ", ".join(a["false_alarms"]) or "-")
    console.print(summary)

    differ = [r for r in rows if r["transcript_only"] != r["human"] or r["full"] != r["human"]]
    if differ:
        table = Table(title="Calls where a judge disagrees with you")
        for col in ("Case", "Category", "You", "Transcript judge", "Full judge", "Your note"):
            table.add_column(col)
        for r in differ:
            table.add_row(r["case_id"], r["category"], _pf(r["human"]),
                          _pf(r["transcript_only"], r["human"]), _pf(r["full"], r["human"]), r["note"])
        console.print(table)
    else:
        console.print("Both judges agree with you on every labelled call.")
    if skipped:
        console.print(f"Not compared (no scores.json verdict; run evaluators.score_run): {', '.join(skipped)}")


def _pf(passed: bool, human: bool | None = None) -> str:
    text = "PASS" if passed else "FAIL"
    if human is not None and passed != human:
        return f"[bold yellow]{text}[/bold yellow]"
    return text


def main() -> None:
    parser = argparse.ArgumentParser(description="Compare judge verdicts with your labels.")
    parser.add_argument("--run", required=True, help="run id, or latest / latest:<agent_version>")
    args = parser.parse_args()
    run_id = resolve_run_id(args.run)
    run_dir = resolve(load_config()["paths"]["runs_dir"]) / run_id
    if not (run_dir / "human_labels.csv").exists():
        print(f"No human labels for run {run_id} yet, so there is nothing to compare.")
        print(f"Label the calls first:  python scripts/label_calls.py --run {args.run}")
        sys.exit(1)
    rows, skipped = collect(run_dir)
    if not rows:
        print(f"None of the labelled calls in {run_id} has a judge verdict yet.")
        print(f"Score the run first:  python -m evaluators.score_run --run {args.run}")
        sys.exit(1)
    print_report(run_id, rows, skipped)


if __name__ == "__main__":
    main()
