"""Create and update test cases in cases/cases.yaml (used by the local API in dev only).

The file is edited as text, one case block at a time, so its comments survive.
Every write is checked first: the whole file must still pass cases.schema.load_cases,
otherwise nothing is written and the errors are raised as CaseError.
"""

from __future__ import annotations

import re
import tempfile
from pathlib import Path
from typing import Any

import yaml

from cases.schema import CASES_PATH, Case, CaseError, load_cases

FIELD_ORDER = [
    "id", "category", "title", "language", "persona", "scenario", "severity", "seed",
    "noise", "pause_ms", "caller_turns", "expected", "must_not",
]


def save_case(entry: dict[str, Any], replace_id: str | None = None, path: Path = CASES_PATH) -> Case:
    """Add a new case (replace_id None) or replace the case `replace_id` with `entry`.

    Returns the saved case. Raises CaseError if the result would be invalid,
    KeyError if replace_id does not exist.
    """
    entry = _clean(entry)
    text = path.read_text(encoding="utf-8")
    block = _dump(entry)
    if replace_id is None:
        if any(c.id == entry.get("id") for c in load_cases(path)):
            raise CaseError(f"Invalid cases:\n  duplicate id '{entry.get('id')}'")
        new_text = text.rstrip("\n") + "\n\n" + block
    else:
        span = _block_span(text, replace_id)
        if span is None:
            raise KeyError(f"No case with id '{replace_id}'")
        new_text = text[: span[0]] + block + text[span[1]:]
    _check(new_text)  # raises CaseError; the file is untouched
    path.write_text(new_text, encoding="utf-8")
    return next(c for c in load_cases(path) if c.id == entry["id"])


def next_case_id(category: str, path: Path = CASES_PATH) -> str:
    """The next free id for a category, e.g. Q6 after Q1..Q5."""
    letter = category[:1].upper()
    used = [int(c.id[1:]) for c in load_cases(path) if c.id.startswith(letter)]
    return f"{letter}{max(used, default=0) + 1}"


def _clean(entry: dict[str, Any]) -> dict[str, Any]:
    """Known fields only, in the file's order; optional flags left out when off."""
    out = {k: entry[k] for k in FIELD_ORDER if k in entry}
    if not out.get("noise"):
        out.pop("noise", None)
    if not out.get("pause_ms"):
        out.pop("pause_ms", None)
    unknown = sorted(set(entry) - set(FIELD_ORDER))
    if unknown:
        raise CaseError(f"Invalid cases:\n  unknown field(s): {', '.join(unknown)}")
    return out


def _dump(entry: dict[str, Any]) -> str:
    raw = yaml.safe_dump([entry], allow_unicode=True, sort_keys=False, width=1000, default_flow_style=False)
    lines = raw.splitlines()
    # safe_dump writes "- id: Q1" at column 0 and the list items under it; indent to the file's style.
    return "\n".join("  " + line if line else line for line in lines) + "\n"


def _block_span(text: str, case_id: str) -> tuple[int, int] | None:
    """Start and end of one case block: from its '  - id:' line to the next case, section comment or EOF."""
    start = re.search(rf"^  - id: {re.escape(case_id)}\s*$", text, flags=re.M)
    if not start:
        return None
    nxt = re.compile(r"^  - id: |^  # ", flags=re.M).search(text, start.end())
    end = nxt.start() if nxt else len(text)
    while end > start.end() and text[end - 2: end] == "\n\n":  # keep the blank line before the next block
        end -= 1
    return start.start(), end


def _check(text: str) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp) / "cases.yaml"
        tmp_path.write_text(text, encoding="utf-8")
        load_cases(tmp_path)
