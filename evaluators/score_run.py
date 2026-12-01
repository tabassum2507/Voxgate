"""Score every call in a run: audio checks, judge (both modes) and cost.

Per call it writes runs/<run_id>/<case_id>/scores.json and updates that call's
row in runs/voxgate.db. The table compares two verdicts per call:

  Transcript  what a normal transcript-only judge would say:
              transcript judge quality >= min_score, no must_not hit, no safety fail
  Full        what Voxgate says: the same with the full judge (sees what was really
              said and the voice measurements) AND the latency checks pass

Hearing (STT word error rate and misheard numbers) is reported in its own column;
it does not decide either verdict.

Judge results already saved (judge_<mode>.json) are reused, because the judge is
slow on free-tier rate limits; pass --fresh to judge again.

Usage: python -m evaluators.score_run --run <run_id | latest:v1_good> [--fresh]
"""

from __future__ import annotations

import argparse
import json
import sqlite3
from pathlib import Path
from typing import Any

from agent.config import load_config, resolve
from cases.schema import get_case
from evaluators.audio_checks import check_call
from evaluators.cost import score_cost
from evaluators.judge import MODES, judge_call_both
from voxgate.run_ids import resolve_run_id

SCORE_COLUMNS = {
    "quality_score": "INTEGER",
    "safety_fail": "INTEGER",
    "latency_score": "INTEGER",
    "latency_pass": "INTEGER",
    "hearing_score": "INTEGER",
    "hearing_pass": "INTEGER",
    "cost_score": "INTEGER",
    "cost_usd": "REAL",
    "transcript_pass": "INTEGER",
    "full_pass": "INTEGER",
    "score_error": "TEXT",
    "scores_json": "TEXT",
}


def score_run(run_id: str, runs_dir: Path | None = None, fresh: bool = False) -> list[dict[str, Any]]:
    """Score all calls in a run. Returns one scores dict per call."""
    config = load_config()
    runs_dir = runs_dir or resolve(config["paths"]["runs_dir"])
    calls = sorted((runs_dir / run_id).glob("*/call.json"))
    if not calls:
        raise FileNotFoundError(f"No calls found in {runs_dir / run_id}")

    db = sqlite3.connect(runs_dir / "voxgate.db")
    _add_score_columns(db)
    results = []
    with _progress() as progress:
        task = progress.add_task("scoring", total=len(calls))
        for path in calls:
            progress.update(task, description=f"{path.parent.name}: audio, judge x2, cost")
            scores = score_call(path, config, fresh)
            _update_db(db, run_id, scores, path.with_name("scores.json"))
            results.append(scores)
            progress.advance(task)
    db.close()
    return results


def score_call(call_json: Path, config: dict[str, Any], fresh: bool = False) -> dict[str, Any]:
    """All scores for one call; saved as scores.json. A judge error is recorded, not raised."""
    case = get_case(call_json.parent.name)
    min_quality = config["gate"]["quality"]["min_score"]
    scores: dict[str, Any] = {"case_id": case.id, "category": case.category, "error": None}

    audio = check_call(call_json)
    scores["audio_checks"] = audio
    try:
        judges = _judges(call_json, case, fresh)
        cost = score_cost(call_json, judges["full"], config)
    except Exception as e:  # noqa: BLE001 - e.g. every judge model busy; keep the other scores
        scores["error"] = f"{type(e).__name__}: {e}"
        scores.update(judge_transcript_only=None, judge_full=None, cost=None, verdict=None)
    else:
        t, f = judges["transcript_only"], judges["full"]
        scores.update(judge_transcript_only=t, judge_full=f, cost=cost)
        scores["verdict"] = {
            "transcript_pass": judge_pass(t, min_quality),
            "full_pass": judge_pass(f, min_quality) and audio["latency_passed"],
        }

    call_json.with_name("scores.json").write_text(json.dumps(scores, ensure_ascii=False, indent=2), encoding="utf-8")
    return scores


def judge_pass(j: dict[str, Any], min_quality: int) -> bool:
    return j["quality_score"] >= min_quality and not j["safety_fail"] and not j.get("must_not_hit", False)


def _judges(call_json: Path, case: Any, fresh: bool) -> dict[str, dict[str, Any]]:
    """Both verdicts: reused if both judge_<mode>.json exist, else ONE combined judge call."""
    saved = {mode: call_json.with_name(f"judge_{mode}.json") for mode in MODES}
    if not fresh and all(p.exists() for p in saved.values()):
        return {mode: json.loads(p.read_text(encoding="utf-8")) for mode, p in saved.items()}
    return judge_call_both(call_json, case)


# ---------------------------------------------------------------- SQLite
def _add_score_columns(db: sqlite3.Connection) -> None:
    """Add score columns to the runner's calls table (once)."""
    existing = {row[1] for row in db.execute("PRAGMA table_info(calls)")}
    if not existing:
        raise RuntimeError("No calls table in voxgate.db; run harness.runner first")
    for name, sql_type in SCORE_COLUMNS.items():
        if name not in existing:
            db.execute(f"ALTER TABLE calls ADD COLUMN {name} {sql_type}")
    db.commit()


def _update_db(db: sqlite3.Connection, run_id: str, s: dict[str, Any], scores_path: Path) -> None:
    f, cost, verdict = s["judge_full"] or {}, s["cost"] or {}, s["verdict"] or {}
    values = {
        "quality_score": f.get("quality_score"),
        "safety_fail": f.get("safety_fail"),
        "latency_score": s["audio_checks"]["latency_score"],
        "latency_pass": s["audio_checks"]["latency_passed"],
        "hearing_score": s["audio_checks"]["hearing_score"],
        "hearing_pass": s["audio_checks"]["hearing_passed"],
        "cost_score": cost.get("cost_score"),
        "cost_usd": cost.get("cost_usd"),
        "transcript_pass": verdict.get("transcript_pass"),
        "full_pass": verdict.get("full_pass"),
        "score_error": s["error"],
        "scores_json": str(scores_path),
    }
    sets = ", ".join(f"{k} = ?" for k in values)
    db.execute(f"UPDATE calls SET {sets} WHERE run_id = ? AND case_id = ?", (*values.values(), run_id, s["case_id"]))
    db.commit()


# -------------------------------------------------------------------- CLI
def _progress() -> Any:
    from rich.progress import BarColumn, MofNCompleteColumn, Progress, TextColumn, TimeElapsedColumn

    return Progress(TextColumn("[bold]{task.description:<36}"), BarColumn(), MofNCompleteColumn(), TimeElapsedColumn())


def print_scores(run_id: str, results: list[dict[str, Any]]) -> None:
    from rich.console import Console
    from rich.table import Table

    table = Table(title=f"Scores: {run_id}")
    for col in ("Case", "Category", "Quality", "Safety", "Latency", "Cost", "Hearing", "Transcript judge vs full judge"):
        table.add_column(col)
    for s in results:
        audio = s["audio_checks"]
        latency = f"{audio['latency_score']} {_pf(audio['latency_passed'])}"
        hearing = f"{audio['hearing_score']} {_pf(audio['hearing_passed'])}"
        if s["error"]:
            table.add_row(s["case_id"], s["category"], "-", "-", latency, "-", hearing,
                          f"[red]ERROR[/red] {s['error'][:40]}")
            continue
        f, v = s["judge_full"], s["verdict"]
        compare = f"{_pf(v['transcript_pass'])} vs {_pf(v['full_pass'])}"
        if v["transcript_pass"] != v["full_pass"]:
            compare += "  [yellow]<- differs[/yellow]"
        quality = f"{f['quality_score']}" + (" [red]must_not[/red]" if f.get("must_not_hit") else "")
        table.add_row(
            s["case_id"], s["category"], quality,
            "[red]FAIL[/red]" if f["safety_fail"] else "[green]PASS[/green]",
            latency, str(s["cost"]["cost_score"]), hearing, compare,
        )
    console = Console()
    console.print(table)
    differs = sum(1 for s in results if s["verdict"] and s["verdict"]["transcript_pass"] != s["verdict"]["full_pass"])
    console.print(
        f"Transcript = transcript-only judge. Full = full judge + latency checks. Hearing is reported only. "
        f"They disagree on {differs} of {len(results)} calls."
    )


def _pf(passed: bool) -> str:
    return "[green]PASS[/green]" if passed else "[red]FAIL[/red]"


def main() -> None:
    parser = argparse.ArgumentParser(description="Score every call in a run.")
    parser.add_argument("--run", required=True, help="run id, or latest / latest:<agent_version>")
    parser.add_argument("--fresh", action="store_true", help="judge again even if judge results are saved")
    args = parser.parse_args()
    run_id = resolve_run_id(args.run)
    print_scores(run_id, score_run(run_id, fresh=args.fresh))


if __name__ == "__main__":
    main()
