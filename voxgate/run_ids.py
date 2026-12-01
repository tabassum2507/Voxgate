"""Which runs exist, and what `latest` / `latest:<agent_version>` means.

A run counts only if its folder sits directly in runs/ and its name does not start
with "_" or "." (so runs/_old and anything archived there is ignored everywhere:
run lists, `latest:`, the API and the dashboard). Runs still listed in voxgate.db
whose folder was moved away are skipped too.
"""

from __future__ import annotations

import sqlite3
from pathlib import Path
from typing import Any


def is_active_run(runs_dir: Path, run_id: str) -> bool:
    if not run_id or run_id[0] in "._" or "/" in run_id or "\\" in run_id:
        return False
    return (runs_dir / run_id).is_dir()


def active_runs(runs_dir: Path) -> list[dict[str, Any]]:
    """Rows from the runs table whose folder is in runs/, newest first."""
    db_path = runs_dir / "voxgate.db"
    if not db_path.exists():
        return []
    with sqlite3.connect(db_path) as db:
        db.row_factory = sqlite3.Row
        rows = db.execute("SELECT * FROM runs ORDER BY started_at DESC, run_id DESC").fetchall()
    return [dict(r) for r in rows if is_active_run(runs_dir, r["run_id"])]


def resolve_run_id(spec: str, runs_dir: Path | None = None) -> str:
    """A run id, or 'latest' / 'latest:<agent_version>' = the newest FINISHED active run."""
    if runs_dir is None:
        from agent.config import load_config, resolve

        runs_dir = resolve(load_config()["paths"]["runs_dir"])
    if not spec.startswith("latest"):
        return spec
    _, _, version = spec.partition(":")
    for run in active_runs(runs_dir):
        if run["finished_at"] and (not version or run["agent_version"] == version):
            return run["run_id"]
    raise ValueError(f"No finished run matches '{spec}' in {runs_dir}")
