"""The `voxgate` command.

    voxgate run --agent v1_good [--baseline latest] [--cases Q1,S1] [--no-fallback]
        run the test calls -> score them -> SHIP / REVIEW / BLOCK
    voxgate replay --run <id | latest:v1_good> [--baseline ...] [--fresh]
        re-score and re-decide an existing run without calling the agent (CI)

--baseline: a run id, `latest`, `latest:<agent_version>`, or `none`.
Without it, the saved baseline (python -m gate.gate --run <id> --set-baseline) is used.
Exit code: 0 SHIP, 1 REVIEW, 2 BLOCK, 3 INCOMPLETE (too many calls not scored).
"""

from __future__ import annotations

import argparse
import sys
from typing import Any

from agent.config import load_config, resolve
from evaluators.score_run import print_scores, score_run
from gate.gate import CATEGORIES, EXIT_CODES, decide
from harness.runner import run_suite
from voxgate.run_ids import resolve_run_id

COLOURS = {"SHIP": "green", "REVIEW": "yellow", "BLOCK": "red", "INCOMPLETE": "blue"}


def cmd_run(args: argparse.Namespace) -> int:
    # Resolve the baseline BEFORE running: afterwards "latest" would be this new run.
    baseline_id, use_saved = _baseline(args.baseline)
    case_ids = [c.strip() for c in args.cases.split(",")] if args.cases else None
    run_id = run_suite(args.agent, case_ids, allow_fallback=not args.no_fallback)
    return _score_and_decide(run_id, baseline_id, use_saved, fresh=False)


def cmd_replay(args: argparse.Namespace) -> int:
    run_id = resolve_run_id(args.run)
    baseline_id, use_saved = _baseline(args.baseline)
    return _score_and_decide(run_id, baseline_id, use_saved, fresh=args.fresh)


def _baseline(spec: str | None) -> tuple[str | None, bool]:
    """(baseline run id or None, whether to fall back to the saved baseline)."""
    if spec is None:
        return None, True
    if spec.lower() == "none":
        return None, False
    return resolve_run_id(spec), False


def _score_and_decide(run_id: str, baseline_id: str | None, use_saved: bool, fresh: bool) -> int:
    print_scores(run_id, score_run(run_id, fresh=fresh))
    if baseline_id == run_id:
        baseline_id, use_saved = None, False  # never compare a run with itself
    result = decide(run_id, baseline_id, use_saved_baseline=use_saved)
    print_decision(result)
    return EXIT_CODES[result["decision"]]


def print_decision(result: dict[str, Any]) -> None:
    from rich.console import Console
    from rich.panel import Panel
    from rich.table import Table
    from rich.text import Text

    colour = COLOURS[result["decision"]]
    console = Console()
    console.print(Panel(
        Text(f"\n{result.get('decision_label', result['decision'])}\n", style=f"bold white on {colour}", justify="center"),
        style=colour, title="Voxgate release decision", subtitle=result["run_id"],
    ))

    table = Table(show_header=True)
    table.add_column("Category")
    table.add_column("Score", justify="right")
    table.add_column("Baseline", justify="right")
    base = result["baseline_scores"] or {}
    for cat in (*CATEGORIES, "hearing"):
        score, old = result["category_scores"][cat], base.get(cat)
        table.add_row(cat + (" (reported only)" if cat == "hearing" else ""),
                      "-" if score is None else f"{score:g}", "-" if old is None else f"{old:g}")
    console.print(table)
    for r in result["reasons"][:5]:
        console.print(f"[{COLOURS[r['severity']]}]{r['severity']}[/] {r['category']}: {r['reason']}")
    if result["unscored_cases"]:
        console.print(f"Not scored (left out, not failures): {', '.join(sorted(result['unscored_cases']))}")
    report = resolve(load_config()["paths"]["runs_dir"]) / result["run_id"] / "report.md"
    console.print(f"\nReport: {report}")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="voxgate", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)

    run = sub.add_parser("run", help="run the test calls, score them, decide")
    run.add_argument("--agent", required=True, help="prompt version, e.g. v1_good")
    run.add_argument("--cases", help="comma-separated case ids (default: all)")
    run.add_argument("--baseline", help="run id, latest, latest:<version>, or none (default: saved baseline)")
    run.add_argument("--no-fallback", action="store_true",
                     help="never switch the agent to a fallback model (clean comparison run)")
    run.set_defaults(func=cmd_run)

    replay = sub.add_parser("replay", help="re-score and re-decide an existing run (no agent calls)")
    replay.add_argument("--run", required=True, help="run id, latest, or latest:<version>")
    replay.add_argument("--baseline", help="run id, latest, latest:<version>, or none (default: saved baseline)")
    replay.add_argument("--fresh", action="store_true", help="call the judge again instead of reusing saved results")
    replay.set_defaults(func=cmd_replay)
    return parser


def main(argv: list[str] | None = None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")  # Devanagari in the Windows console
    args = build_parser().parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
