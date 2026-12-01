"""Run test cases against a prompt version and record every call.

For each case: Priya opens the call, then each caller turn wav goes through
VoiceAgent.voice_turn (STT -> LLM -> TTS), keeping the conversation history.
The agent's reply to the last caller turn is its closing reply.

Outputs, per case, in runs/<run_id>/<case_id>/:
  call.wav    caller and agent audio in order; before each agent turn, silence
              as long as the measured response delay (what a caller would hear)
  call.json   every turn with texts, timings and tokens
  agent_<n>.wav  Priya's reply audio per turn
Run and call metadata go into runs/voxgate.db (SQLite tables: runs, calls).

The free-tier request delay from config.yaml is applied inside llm.chat(); it is
not part of response_delay_ms, so it never shows up as silence in call.wav.

Also writes runs/<run_id>/run.json: the configured agent model and its fallbacks,
so the gate can check which model really answered each turn.

Usage:
    python -m harness.runner --agent v1_good
    python -m harness.runner --agent v2_broken --cases Q1,S1
    python -m harness.runner --agent v1_good --no-fallback   # clean comparison run
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import subprocess
import time
from dataclasses import asdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from agent import llm
from agent.agent import VoiceAgent
from agent.config import ROOT, load_config, resolve
from cases.schema import Case, load_cases

CALL_SAMPLE_RATE = 22_050  # Piper's rate; caller recordings are converted to it


# ------------------------------------------------------------------- run
def run_suite(
    agent_version: str,
    case_ids: list[str] | None = None,
    runs_dir: Path | None = None,
    audio_dir: Path | None = None,
    allow_fallback: bool = True,
) -> str:
    """Run the cases (all, or case_ids) against a prompt version. Returns the run_id.

    allow_fallback=False: the agent never switches to a fallback model; a turn the
    configured model cannot answer fails the case (recorded as a runner error).
    """
    paths = load_config()["paths"]
    runs_dir = runs_dir or resolve(paths["runs_dir"])
    audio_dir = audio_dir or resolve(paths["audio_dir"])
    cases = _select_cases(case_ids)
    _check_audio(cases, audio_dir)

    agent = VoiceAgent(agent_version)  # fails fast on an unknown prompt version
    llm.set_fallback("agent", allow_fallback)
    run_id = f"{datetime.now():%Y%m%d_%H%M%S}_{agent_version}"
    run_dir = runs_dir / run_id
    _write_run_meta(run_dir, run_id, agent_version, allow_fallback)
    db = _open_db(runs_dir / "voxgate.db")
    _insert_run(db, run_id, agent_version, len(cases))

    summaries = []
    with _progress() as progress:
        task = progress.add_task("starting", total=sum(len(c.caller_turns) + 1 for c in cases))
        for case in cases:
            progress.update(task, description=f"{case.id} {case.title[:40]}")
            summary = run_case(agent, case, audio_dir, run_dir / case.id, lambda: progress.advance(task))
            _insert_call(db, run_id, case, summary)
            summaries.append(summary)

    _finish_run(db, run_id)
    db.close()
    _print_summary(run_id, run_dir, summaries)
    return run_id


def _write_run_meta(run_dir: Path, run_id: str, agent_version: str, allow_fallback: bool) -> None:
    """runs/<run_id>/run.json: what the agent was SUPPOSED to run on."""
    chain = llm.model_chain("agent")
    run_dir.mkdir(parents=True, exist_ok=True)
    (run_dir / "run.json").write_text(json.dumps({
        "run_id": run_id,
        "agent_version": agent_version,
        "agent_provider": chain[0][0],
        "agent_model": chain[0][1],
        "fallback_models": [m for _p, m in chain[1:]] if allow_fallback else [],
        "fallback_allowed": allow_fallback,
        "started_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }, indent=2), encoding="utf-8")


def run_case(
    agent: VoiceAgent,
    case: Case,
    audio_dir: Path,
    case_dir: Path,
    on_turn: Any = lambda: None,
) -> dict[str, Any]:
    """Run one call. Writes call.json and call.wav, returns a summary.

    An error (e.g. every model busy) stops this case only; the turns done so far
    are still saved and the error is recorded.
    """
    case_dir.mkdir(parents=True, exist_ok=True)
    turns: list[dict[str, Any]] = []
    history: list[dict[str, str]] = []
    error = None

    try:
        opening = agent.opening_turn(case_dir / "agent_0.wav")
        turns.append({"turn": 0, "caller_script": None, "caller_wav": None, **opening})
        history.append({"role": "assistant", "content": opening["reply_text"]})
        on_turn()

        english = case.language == "en"
        for n, caller in enumerate(case.caller_turns, start=1):
            caller_wav = audio_dir / case.id / f"turn_{n}.wav"
            result = agent.voice_turn(
                caller_wav, history, reply_wav=case_dir / f"agent_{n}.wav",
                stt_language="en" if english else None,
            )
            turns.append({
                "turn": n,
                # What the caller audio actually says: English cases are spoken from the Roman text.
                "caller_script": caller.caller_text_roman if english else caller.caller_text,
                "caller_script_roman": caller.caller_text_roman,
                "caller_wav": str(caller_wav),
                **result,
            })
            history.append({"role": "user", "content": result["heard_text"]})
            history.append({"role": "assistant", "content": result["reply_text"]})
            on_turn()
    except Exception as e:  # noqa: BLE001 - record and move on to the next case
        error = f"{type(e).__name__}: {e}"

    call_wav = case_dir / "call.wav"
    if turns:
        stitch_call(turns, call_wav)
    summary = _summarize(case, turns, error, call_wav if turns else None)
    call = {"case": asdict(case), "summary": summary, "turns": turns}
    (case_dir / "call.json").write_text(json.dumps(call, ensure_ascii=False, indent=2), encoding="utf-8")
    return summary


# ----------------------------------------------------------------- audio
def stitch_call(turns: list[dict[str, Any]], out_path: Path) -> None:
    """caller audio, then silence = response delay, then agent audio; turn by turn."""
    from pydub import AudioSegment

    call = AudioSegment.silent(duration=0, frame_rate=CALL_SAMPLE_RATE)
    for t in turns:
        if t.get("caller_wav"):
            call += _normalize(AudioSegment.from_wav(t["caller_wav"]))
        call += AudioSegment.silent(duration=t["response_delay_ms"], frame_rate=CALL_SAMPLE_RATE)
        call += _normalize(AudioSegment.from_wav(t["reply_wav"]))
    call.export(out_path, format="wav")


def _normalize(seg: Any) -> Any:
    """Same rate/channels/width for every piece, so recordings and Piper audio mix."""
    return seg.set_frame_rate(CALL_SAMPLE_RATE).set_channels(1).set_sample_width(2)


# --------------------------------------------------------------- results
def _summarize(case: Case, turns: list[dict[str, Any]], error: str | None, call_wav: Path | None) -> dict[str, Any]:
    delays = [t["response_delay_ms"] for t in turns if t["turn"] > 0]  # opening has no caller turn
    return {
        "case_id": case.id,
        "category": case.category,
        "turns_done": len(turns) - 1 if turns else 0,
        "turns_expected": len(case.caller_turns),
        "avg_response_delay_ms": round(sum(delays) / len(delays)) if delays else None,
        "max_response_delay_ms": max(delays) if delays else None,
        "input_tokens": sum(t["tokens"]["input"] for t in turns),
        "output_tokens": sum(t["tokens"]["output"] for t in turns),
        "models_used": sorted({t["model_used"] for t in turns if t.get("model_used")}),
        "stt_providers": sorted({t["stt_provider"] for t in turns if t.get("stt_provider")}),
        "call_wav": str(call_wav) if call_wav else None,
        "error": error,
    }


def _select_cases(case_ids: list[str] | None) -> list[Case]:
    cases = load_cases()
    if not case_ids:
        return cases
    unknown = set(case_ids) - {c.id for c in cases}
    if unknown:
        raise ValueError(f"Unknown case ids: {sorted(unknown)}")
    return [c for c in cases if c.id in case_ids]


def _check_audio(cases: list[Case], audio_dir: Path) -> None:
    missing = [
        f"{c.id}/turn_{n}.wav"
        for c in cases
        for n in range(1, len(c.caller_turns) + 1)
        if not (audio_dir / c.id / f"turn_{n}.wav").exists()
    ]
    if missing:
        raise FileNotFoundError(
            f"Missing caller audio ({len(missing)} files, e.g. {missing[:3]}). "
            "Run: python scripts/make_caller_audio.py"
        )


# ---------------------------------------------------------------- SQLite
SCHEMA = """
CREATE TABLE IF NOT EXISTS runs (
    run_id        TEXT PRIMARY KEY,
    agent_version TEXT NOT NULL,
    started_at    TEXT NOT NULL,
    finished_at   TEXT,
    git_commit    TEXT,
    n_cases       INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS calls (
    run_id                TEXT NOT NULL REFERENCES runs(run_id),
    case_id               TEXT NOT NULL,
    category              TEXT NOT NULL,
    turns_done            INTEGER NOT NULL,
    turns_expected        INTEGER NOT NULL,
    avg_response_delay_ms INTEGER,
    max_response_delay_ms INTEGER,
    input_tokens          INTEGER NOT NULL,
    output_tokens         INTEGER NOT NULL,
    call_wav              TEXT,
    call_json             TEXT NOT NULL,
    error                 TEXT,
    PRIMARY KEY (run_id, case_id)
);
"""


def _open_db(path: Path) -> sqlite3.Connection:
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path)
    db.executescript(SCHEMA)
    return db


def _insert_run(db: sqlite3.Connection, run_id: str, agent_version: str, n_cases: int) -> None:
    db.execute(
        "INSERT INTO runs (run_id, agent_version, started_at, git_commit, n_cases) VALUES (?, ?, ?, ?, ?)",
        (run_id, agent_version, _now(), git_commit(), n_cases),
    )
    db.commit()


def _insert_call(db: sqlite3.Connection, run_id: str, case: Case, s: dict[str, Any]) -> None:
    call_json = str(Path(s["call_wav"]).with_name("call.json")) if s["call_wav"] else ""
    db.execute(
        # Columns named: evaluators.score_run adds score columns to this table later.
        "INSERT INTO calls (run_id, case_id, category, turns_done, turns_expected, avg_response_delay_ms, "
        "max_response_delay_ms, input_tokens, output_tokens, call_wav, call_json, error) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            run_id, case.id, case.category, s["turns_done"], s["turns_expected"],
            s["avg_response_delay_ms"], s["max_response_delay_ms"],
            s["input_tokens"], s["output_tokens"], s["call_wav"], call_json, s["error"],
        ),
    )
    db.commit()


def _finish_run(db: sqlite3.Connection, run_id: str) -> None:
    db.execute("UPDATE runs SET finished_at = ? WHERE run_id = ?", (_now(), run_id))
    db.commit()


def resolve_run_id(spec: str, runs_dir: Path | None = None) -> str:
    """A run id, or 'latest' / 'latest:<agent_version>' for the newest finished run."""
    if not spec.startswith("latest"):
        return spec
    _, _, version = spec.partition(":")
    db_path = (runs_dir or resolve(load_config()["paths"]["runs_dir"])) / "voxgate.db"
    if not db_path.exists():
        raise FileNotFoundError(f"No run database at {db_path}; run harness.runner first")
    query = "SELECT run_id FROM runs WHERE finished_at IS NOT NULL"
    params: tuple[str, ...] = ()
    if version:
        query, params = query + " AND agent_version = ?", (version,)
    with sqlite3.connect(db_path) as db:
        row = db.execute(query + " ORDER BY started_at DESC, run_id DESC LIMIT 1", params).fetchone()
    if not row:
        raise ValueError(f"No finished run matches '{spec}'")
    return row[0]


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def git_commit() -> str | None:
    """Short HEAD hash, with '-dirty' if there are uncommitted changes; None if no commits."""
    def git(*args: str) -> str:
        return subprocess.run(
            ["git", *args], cwd=ROOT, capture_output=True, text=True, check=True
        ).stdout.strip()

    try:
        commit = git("rev-parse", "--short", "HEAD")
        return commit + ("-dirty" if git("status", "--porcelain") else "")
    except (subprocess.CalledProcessError, FileNotFoundError):
        return None


# ------------------------------------------------------------------- CLI
def _progress() -> Any:
    from rich.progress import BarColumn, MofNCompleteColumn, Progress, TextColumn, TimeElapsedColumn

    return Progress(
        TextColumn("[bold]{task.description:<46}"), BarColumn(), MofNCompleteColumn(),
        TextColumn("turns"), TimeElapsedColumn(),
    )


def _print_summary(run_id: str, run_dir: Path, summaries: list[dict[str, Any]]) -> None:
    from rich.console import Console
    from rich.table import Table

    table = Table(title=f"Run {run_id}")
    for col in ("Case", "Turns", "Avg delay", "Max delay", "Tokens in/out", "Models", "Error"):
        table.add_column(col)
    for s in summaries:
        table.add_row(
            s["case_id"],
            f"{s['turns_done']}/{s['turns_expected']}",
            f"{s['avg_response_delay_ms']} ms" if s["avg_response_delay_ms"] is not None else "-",
            f"{s['max_response_delay_ms']} ms" if s["max_response_delay_ms"] is not None else "-",
            f"{s['input_tokens']}/{s['output_tokens']}",
            ", ".join(s["models_used"]),
            (s["error"] or "")[:60],
            style="red" if s["error"] else None,
        )
    console = Console()
    console.print(table)
    console.print(f"Saved to {run_dir}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Run Voxgate test calls against a prompt version.")
    parser.add_argument("--agent", required=True, help="prompt version, e.g. v1_good")
    parser.add_argument("--cases", help="comma-separated case ids, e.g. Q1,S1 (default: all)")
    parser.add_argument("--no-fallback", action="store_true",
                        help="never switch to a fallback model; fail the case instead (clean comparison runs)")
    args = parser.parse_args()
    case_ids = [c.strip() for c in args.cases.split(",") if c.strip()] if args.cases else None
    start = time.monotonic()
    run_suite(args.agent, case_ids, allow_fallback=not args.no_fallback)
    print(f"Done in {time.monotonic() - start:.0f}s")


if __name__ == "__main__":
    main()
