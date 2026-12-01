"""Read-only views of runs/voxgate.db and the runs/ folders, as plain dicts.

Shared by the API (api/main.py) and the static export (scripts/export_static.py),
so both serve exactly the same JSON. Nothing here calls the agent or the judge;
decisions are computed from saved scores.json files and report.md is not rewritten.
"""

from __future__ import annotations

import json
import re
import sqlite3
from pathlib import Path
from typing import Any, Callable

from evaluators.hindi_text import canonical_tokens, find_numbers, mostly_roman, normalize_tokens
from gate.gate import CATEGORIES, decide
from voxgate.run_ids import active_runs, is_active_run

CASE_ID = re.compile(r"^[A-Z]\d{1,3}$")
AudioUrl = Callable[[str, str], str]  # (run_id, case_id) -> url of call.wav


class NotFound(LookupError):
    """Unknown run or call."""


def list_runs(runs_dir: Path) -> list[dict[str, Any]]:
    """Active runs (folder directly in runs/, not runs/_old), newest first, with decisions."""
    runs = []
    for run in active_runs(runs_dir):
        run["date"] = run["started_at"]
        run.update(_decision_summary(runs_dir, run["run_id"]))
        run["unscored_calls"] = max(0, run["n_cases"] - run["scored_calls"])
        runs.append(run)
    return runs


def run_detail(runs_dir: Path, run_id: str, audio_url: AudioUrl) -> dict[str, Any]:
    """Category scores, reasons and a summary of every call in one run."""
    run_dir = _run_dir(runs_dir, run_id)
    meta = _run_meta(runs_dir, run_id)
    result = _decide(runs_dir, run_id)
    calls = [_call_summary(p.parent, run_id, audio_url) for p in sorted(run_dir.glob("*/call.json"))]
    return {**meta, **(result or {"decision": "UNKNOWN"}), "calls": calls}


def call_detail(runs_dir: Path, run_id: str, case_id: str, audio_url: AudioUrl) -> dict[str, Any]:
    """Turns, scores and judge reasons for one call."""
    case_dir = _case_dir(runs_dir, run_id, case_id)
    call = _read_json(case_dir / "call.json")
    scores = _read_json(case_dir / "scores.json")
    judges = {
        mode: (scores or {}).get(f"judge_{mode}") or _read_json(case_dir / f"judge_{mode}.json")
        for mode in ("transcript_only", "full")
    }
    return {
        "run_id": run_id,
        "case": call["case"],
        "summary": call.get("summary"),
        "turns": [{**t, "heard_words": heard_words(t)} if t["turn"] > 0 else t for t in call["turns"]],
        "audio_url": audio_url(run_id, case_id),
        "scored": bool(scores and scores.get("verdict")),
        "verdict": (scores or {}).get("verdict"),
        "audio_checks": (scores or {}).get("audio_checks") or _read_json(case_dir / "audio_checks.json"),
        "cost": (scores or {}).get("cost"),
        "judge": {
            mode: None if not j else {
                "quality_score": j["quality_score"],
                "safety_fail": j["safety_fail"],
                "must_not_hit": j.get("must_not_hit"),
                "rubric": j["rubric"],
                "expected": j["expected"],
                "must_not": j["must_not"],
                "reasons": j["reasons"],
                "judge_model": j.get("judge_model"),
            }
            for mode, j in judges.items()
        },
        "error": (scores or {}).get("error"),
    }


def call_audio_path(runs_dir: Path, run_id: str, case_id: str) -> Path:
    path = _case_dir(runs_dir, run_id, case_id) / "call.wav"
    if not path.exists():
        raise NotFound(f"No call.wav for {run_id}/{case_id}")
    return path


def finding(runs_dir: Path, run_id: str) -> dict[str, Any]:
    """The run's finding.md (written by scripts/finding.py), or null if there is none yet."""
    path = _run_dir(runs_dir, run_id) / "finding.md"
    return {"run_id": run_id, "markdown": path.read_text(encoding="utf-8") if path.exists() else None}


def compare(runs_dir: Path, a: str, b: str) -> dict[str, Any]:
    """Category scores of run b minus run a (positive = b is better)."""
    ra, rb = _decide(runs_dir, a), _decide(runs_dir, b)
    if ra is None or rb is None:
        raise NotFound("Both runs need saved calls to compare")
    rows = []
    for cat in (*CATEGORIES, "hearing"):
        sa, sb = ra["category_scores"][cat], rb["category_scores"][cat]
        diff = round(sb - sa, 1) if sa is not None and sb is not None else None
        pct = round(100 * diff / sa, 1) if diff is not None and sa else None
        rows.append({"category": cat, "a": sa, "b": sb, "diff": diff, "pct": pct})
    return {
        "a": {"run_id": a, "decision": ra["decision"]},
        "b": {"run_id": b, "decision": rb["decision"]},
        "categories": rows,
        "newly_failing": {cat: sorted(set(rb["failing_cases"][cat]) - set(ra["failing_cases"][cat]))
                          for cat in (*CATEGORIES, "hearing")},
    }


def heard_words(turn: dict[str, Any]) -> list[dict[str, Any]]:
    """Each word STT heard, with ok=False if it does not match what the caller said.

    Words are compared the same way as WER (evaluators/hindi_text.py): punctuation,
    nukta and chandrabindu ignored, English words via the lexicon, and numbers by
    value, so "30" for "तीस" or "experience" for "एक्सपीरियंस" is not a mishearing.
    """
    reference = turn.get("caller_script") or ""
    if turn.get("caller_script_roman") and mostly_roman(turn["heard_text"]) and not mostly_roman(reference):
        reference = turn["caller_script_roman"]
    ref_keys = [k for k in (_word_key(w) for w in reference.split()) if k]
    words = turn["heard_text"].split()
    keys = [_word_key(w) for w in words]
    matched = _lcs_matches(ref_keys, keys)
    ref_values = {p.value for p in find_numbers(normalize_tokens(reference))}
    out = []
    for i, (word, key) in enumerate(zip(words, keys)):
        is_number = key.replace(".", "", 1).isdigit()
        ok = not key or i in matched or (is_number and float(key) in ref_values)
        out.append({"word": word, "ok": ok})
    return out


def _word_key(word: str) -> str:
    return " ".join(canonical_tokens(word))


def _lcs_matches(ref: list[str], hyp: list[str]) -> set[int]:
    """Indexes in hyp that are part of a longest common subsequence with ref."""
    n, m = len(ref), len(hyp)
    dp = [[0] * (m + 1) for _ in range(n + 1)]
    for i in range(n - 1, -1, -1):
        for j in range(m - 1, -1, -1):
            dp[i][j] = dp[i + 1][j + 1] + 1 if ref[i] == hyp[j] and hyp[j] else max(dp[i + 1][j], dp[i][j + 1])
    i = j = 0
    matched: set[int] = set()
    while i < n and j < m:
        if ref[i] == hyp[j] and hyp[j]:
            matched.add(j)
            i, j = i + 1, j + 1
        elif dp[i + 1][j] >= dp[i][j + 1]:
            i += 1
        else:
            j += 1
    return matched


# --------------------------------------------------------------- helpers
def _decide(runs_dir: Path, run_id: str) -> dict[str, Any] | None:
    _run_dir(runs_dir, run_id)
    try:
        return decide(run_id, runs_dir=runs_dir, write=False)
    except (FileNotFoundError, json.JSONDecodeError, KeyError):
        return None  # no calls yet, or a scores.json being written right now


def _decision_summary(runs_dir: Path, run_id: str) -> dict[str, Any]:
    try:
        r = _decide(runs_dir, run_id)
    except NotFound:
        r = None
    if not r:
        return {"decision": "UNKNOWN", "category_scores": None, "scored_calls": 0}
    return {"decision": r["decision"], "decision_label": r["decision_label"],
            "comparable": r["integrity"]["comparable"], "category_scores": r["category_scores"],
            "scored_calls": r["metrics"]["scored_calls"], "baseline_run_id": r["baseline_run_id"]}


def _call_summary(case_dir: Path, run_id: str, audio_url: AudioUrl) -> dict[str, Any]:
    call = _read_json(case_dir / "call.json")
    s = _read_json(case_dir / "scores.json") or {}
    full, audio = s.get("judge_full") or {}, s.get("audio_checks") or {}
    return {
        "case_id": case_dir.name,
        "category": call["case"]["category"],
        "title": call["case"]["title"],
        "turns": len(call["turns"]),
        "scored": bool(s.get("verdict")),
        "error": s.get("error") or (call.get("summary") or {}).get("error"),
        "quality_score": full.get("quality_score"),
        "safety_fail": full.get("safety_fail"),
        "latency_score": audio.get("latency_score"),
        "latency_passed": audio.get("latency_passed", audio.get("passed")),
        "hearing_score": audio.get("hearing_score"),
        "cost_score": (s.get("cost") or {}).get("cost_score"),
        "transcript_pass": (s.get("verdict") or {}).get("transcript_pass"),
        "full_pass": (s.get("verdict") or {}).get("full_pass"),
        "audio_url": audio_url(run_id, case_dir.name),
    }


def _run_meta(runs_dir: Path, run_id: str) -> dict[str, Any]:
    with sqlite3.connect(runs_dir / "voxgate.db") as db:
        db.row_factory = sqlite3.Row
        row = db.execute("SELECT * FROM runs WHERE run_id = ?", (run_id,)).fetchone()
    return dict(row) if row else {"run_id": run_id}


def _run_dir(runs_dir: Path, run_id: str) -> Path:
    # Only active runs: real folders directly under runs/, not runs/_old, no path tricks.
    if not is_active_run(runs_dir, run_id):
        raise NotFound(f"Unknown run '{run_id}'")
    return runs_dir / run_id


def _case_dir(runs_dir: Path, run_id: str, case_id: str) -> Path:
    if not CASE_ID.match(case_id):
        raise NotFound(f"Unknown case '{case_id}'")
    path = _run_dir(runs_dir, run_id) / case_id
    if not (path / "call.json").exists():
        raise NotFound(f"Unknown call {run_id}/{case_id}")
    return path


def _read_json(path: Path) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None
    except json.JSONDecodeError:
        return None  # being written right now
