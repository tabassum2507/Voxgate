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

One judge model per run: the first judge model (config.yaml llm.judge) that answers
is recorded in run.json and used for every call of the run. If that model is
rate-limited mid-run, scoring PAUSES (the remaining calls are left as they were);
run score_run again later and it resumes with the same model. Saved verdicts from
any other model are judged again, so a run's verdicts never mix models.

Usage: python -m evaluators.score_run --run <run_id | latest:v1_good> [--fresh]
"""

from __future__ import annotations

import argparse
import json
import sqlite3
from pathlib import Path
from typing import Any

from agent import llm
from agent.config import load_config, resolve
from cases.schema import get_case
from evaluators.audio_checks import check_call
from evaluators.cost import score_cost
from evaluators.dimensions import dimension_scores
from evaluators.judge import MODES, RUBRIC, judge_call_both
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


class JudgePaused(RuntimeError):
    """The run's judge model is rate-limited; scoring stops and resumes later with it."""


class RunJudge:
    """Makes sure every judge verdict in one run comes from the same model."""

    def __init__(self, run_dir: Path, fresh: bool) -> None:
        self.run_dir = run_dir
        self.pinned: tuple[str, str] | None = None if fresh else recorded_judge(run_dir)

    def accepts(self, verdict: dict[str, Any]) -> bool:
        """A saved verdict can be reused only if it came from this run's judge model."""
        return self.pinned is None or verdict.get("judge_model") == self.pinned[1]

    def judge(self, ask: Any) -> dict[str, dict[str, Any]]:
        """Run ask() on the pinned model; before the first verdict, rotate until one answers."""
        candidates = [self.pinned] if self.pinned else llm.model_chain("judge")
        for pair in candidates:
            llm.pin_model("judge", pair)
            try:
                result = ask()
            except llm.AllModelsBusyError as e:
                if self.pinned:
                    raise JudgePaused(
                        f"judge model {pair[0]}:{pair[1]} is rate-limited; this run must keep the same "
                        "judge, so scoring is paused. Run the same score_run command later to resume."
                    ) from e
                print(f"judge {pair[0]}:{pair[1]} busy before this run's first verdict -> trying the next model")
                continue
            finally:
                llm.pin_model("judge", None)
            if not self.pinned:
                self.pinned = pair
                self.record("in progress")
            return result
        raise JudgePaused("every judge model is rate-limited; run score_run again later")

    def record(self, status: str) -> None:
        if self.pinned:
            _write_run_meta(self.run_dir, {"judge": {
                "provider": self.pinned[0], "model": self.pinned[1], "status": status,
            }})


def recorded_judge(run_dir: Path) -> tuple[str, str] | None:
    """The run's judge (provider, model): from run.json, else the model most saved verdicts used."""
    meta = _read_run_meta(run_dir).get("judge") or {}
    if meta.get("model"):
        return meta["provider"], meta["model"]
    counts: dict[tuple[str, str], int] = {}
    for path in run_dir.glob("*/judge_full.json"):
        v = json.loads(path.read_text(encoding="utf-8"))
        if v.get("judge_model"):
            pair = (v.get("judge_provider") or "", v["judge_model"])
            counts[pair] = counts.get(pair, 0) + 1
    return max(counts, key=lambda k: counts[k]) if counts else None


def _read_run_meta(run_dir: Path) -> dict[str, Any]:
    path = run_dir / "run.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


def _write_run_meta(run_dir: Path, update: dict[str, Any]) -> None:
    meta = {**_read_run_meta(run_dir), **update}
    (run_dir / "run.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")


def score_run(run_id: str, runs_dir: Path | None = None, fresh: bool = False) -> list[dict[str, Any]]:
    """Score all calls in a run. Returns one scores dict per call scored this time.

    Stops early (paused) if the run's judge model is rate-limited; see JudgePaused.
    """
    config = load_config()
    runs_dir = runs_dir or resolve(config["paths"]["runs_dir"])
    calls = sorted((runs_dir / run_id).glob("*/call.json"))
    if not calls:
        raise FileNotFoundError(f"No calls found in {runs_dir / run_id}")

    db = sqlite3.connect(runs_dir / "voxgate.db")
    _add_score_columns(db)
    judge = RunJudge(runs_dir / run_id, fresh)
    results, paused = [], None
    with _progress() as progress:
        task = progress.add_task("scoring", total=len(calls))
        for path in calls:
            progress.update(task, description=f"{path.parent.name}: audio, judge x2, cost")
            try:
                scores = score_call(path, config, fresh, judge)
            except JudgePaused as e:
                paused = f"Paused at {path.parent.name}: {e}"
                break
            _update_db(db, run_id, scores, path.with_name("scores.json"))
            results.append(scores)
            progress.advance(task)
    db.close()
    judge.record("paused" if paused else "complete")
    if judge.pinned:
        print(f"Judge for this run: {judge.pinned[0]}:{judge.pinned[1]}")
    if paused:
        print(paused)
    return results


def score_call(
    call_json: Path, config: dict[str, Any], fresh: bool = False, judge: RunJudge | None = None
) -> dict[str, Any]:
    """All scores for one call; saved as scores.json. A judge error is recorded, not raised;
    a paused judge (JudgePaused) is raised and nothing is saved for this call."""
    case = get_case(call_json.parent.name)
    min_quality = config["gate"]["quality"]["min_score"]
    scores: dict[str, Any] = {"case_id": case.id, "category": case.category, "error": None}

    call = json.loads(call_json.read_text(encoding="utf-8"))
    if "turns" in call and not call["turns"]:
        # Nothing was recorded (e.g. the agent quota ran out): a test-setup problem, not an
        # agent failure. Left unscored, and no judge quota is spent on an empty call.
        error = (call.get("summary") or {}).get("error") or "no turns recorded"
        scores.update(error=f"not judged: no turns recorded ({error[:120]})", audio_checks=None,
                      judge_transcript_only=None, judge_full=None, cost=None, verdict=None)
        call_json.with_name("scores.json").write_text(json.dumps(scores, ensure_ascii=False, indent=2), encoding="utf-8")
        return scores

    audio = check_call(call_json)
    scores["audio_checks"] = audio
    try:
        judges = _judges(call_json, case, fresh, judge or RunJudge(call_json.parent.parent, fresh))
        cost = score_cost(call_json, judges["full"], config)
    except JudgePaused:
        raise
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
        scores["dimensions"] = dimension_scores(scores)  # the six dimensions (evaluators/dimensions.yaml)
        scores["diagnosis"] = f.get("diagnosis")  # judge's root cause + suggested fix, saved at eval time

    call_json.with_name("scores.json").write_text(json.dumps(scores, ensure_ascii=False, indent=2), encoding="utf-8")
    return scores


def judge_pass(j: dict[str, Any], min_quality: int) -> bool:
    return j["quality_score"] >= min_quality and not j["safety_fail"] and not j.get("must_not_hit", False)


def _judges(call_json: Path, case: Any, fresh: bool, judge: RunJudge) -> dict[str, dict[str, Any]]:
    """Both verdicts: reused if both judge_<mode>.json exist and came from this run's judge
    model, else ONE combined judge call on that model."""
    saved = {mode: call_json.with_name(f"judge_{mode}.json") for mode in MODES}
    if not fresh and all(p.exists() for p in saved.values()):
        verdicts = {mode: json.loads(p.read_text(encoding="utf-8")) for mode, p in saved.items()}
        # Reuse only verdicts from this run's judge model that have every current rubric item
        # (older ones, judged before relevance / no_hallucination were added, are judged again).
        if all(judge.accepts(v) and set(RUBRIC) <= set(v.get("rubric") or {}) for v in verdicts.values()):
            return verdicts
    return judge.judge(lambda: judge_call_both(call_json, case))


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
    audio = s["audio_checks"] or {}  # None for a call with no turns
    values = {
        "quality_score": f.get("quality_score"),
        "safety_fail": f.get("safety_fail"),
        "latency_score": audio.get("latency_score"),
        "latency_pass": audio.get("latency_passed"),
        "hearing_score": audio.get("hearing_score"),
        "hearing_pass": audio.get("hearing_passed"),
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
        audio = s["audio_checks"] or {"latency_score": "-", "latency_passed": None, "hearing_score": "-", "hearing_passed": None}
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
