"""Load and validate cases/cases.yaml.

Usage: python -m cases.schema   (prints a summary, or the validation errors)
"""

from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml

CASES_PATH = Path(__file__).resolve().parent / "cases.yaml"
PERSONAS_PATH = Path(__file__).resolve().parent / "personas.yaml"
CATEGORIES = ("quality", "safety", "latency", "cost")
LANGUAGES = ("en", "hindi", "hinglish")
SCENARIOS = ("happy_path", "interruption", "unclear_input", "edge_case", "adversarial")
SEVERITIES = ("critical", "major", "minor")
CASE_ID = re.compile(r"^[A-Z]\d{1,3}$")
LATIN = re.compile(r"[A-Za-z]")


class CaseError(ValueError):
    """Raised when cases.yaml is invalid."""


@dataclass(frozen=True)
class CallerTurn:
    caller_text: str  # Devanagari: what TTS speaks and the STT ground truth
    caller_text_roman: str  # same line in Roman script, for humans


@dataclass(frozen=True)
class Case:
    id: str
    category: str
    title: str
    language: str
    caller_turns: list[CallerTurn]
    expected: list[str]
    must_not: list[str]
    # Test metadata (cases/cases.yaml header). Defaults only for old call.json files.
    persona: str = ""
    scenario: str = ""
    severity: str = "major"
    seed: int | None = None
    noise: bool = False
    pause_ms: int = 0


def load_cases(path: str | Path = CASES_PATH) -> list[Case]:
    """Load every case, raising CaseError listing all problems found."""
    with open(path, encoding="utf-8") as f:
        raw = yaml.safe_load(f) or {}
    entries = raw.get("cases")
    if not isinstance(entries, list) or not entries:
        raise CaseError(f"{path}: expected a non-empty 'cases' list")

    errors = [err for i, entry in enumerate(entries) for err in _validate(entry, i)]
    ids = [e.get("id") for e in entries if isinstance(e, dict)]
    errors += [f"duplicate id '{i}'" for i, n in Counter(ids).items() if n > 1]
    if errors:
        raise CaseError("Invalid cases:\n  " + "\n  ".join(errors))

    return [
        Case(**{**entry, "caller_turns": [CallerTurn(**t) for t in entry["caller_turns"]]})
        for entry in entries
    ]


def load_personas(path: str | Path = PERSONAS_PATH) -> list[dict[str, str]]:
    """Caller personas: [{id, name, description}] from cases/personas.yaml."""
    with open(path, encoding="utf-8") as f:
        return (yaml.safe_load(f) or {}).get("personas") or []


def get_case(case_id: str, path: str | Path = CASES_PATH) -> Case:
    for case in load_cases(path):
        if case.id == case_id:
            return case
    raise KeyError(f"No case with id '{case_id}'")


def _validate(entry: Any, index: int) -> list[str]:
    if not isinstance(entry, dict):
        return [f"case #{index + 1}: must be a mapping"]
    where = f"case {entry.get('id', f'#{index + 1}')}"
    errors: list[str] = []

    allowed = set(Case.__dataclass_fields__)
    errors += [f"{where}: unknown field '{k}'" for k in entry if k not in allowed]

    for key in ("id", "title"):
        if not _non_empty_str(entry.get(key)):
            errors.append(f"{where}: '{key}' must be a non-empty string")
    if _non_empty_str(entry.get("id")) and not CASE_ID.match(entry["id"]):
        errors.append(f"{where}: 'id' must be a capital letter and 1-3 digits, e.g. Q6")
    errors += _validate_metadata(entry, where)
    if entry.get("category") not in CATEGORIES:
        errors.append(f"{where}: 'category' must be one of {CATEGORIES}")
    if entry.get("language") not in LANGUAGES:
        errors.append(f"{where}: 'language' must be one of {LANGUAGES}")
    errors += _validate_turns(entry.get("caller_turns"), where)
    for key in ("expected", "must_not"):
        value = entry.get(key)
        if not isinstance(value, list) or not value or not all(map(_non_empty_str, value)):
            errors.append(f"{where}: '{key}' must be a non-empty list of strings")
    if not isinstance(entry.get("noise", False), bool):
        errors.append(f"{where}: 'noise' must be true or false")
    pause = entry.get("pause_ms", 0)
    if not isinstance(pause, int) or isinstance(pause, bool) or pause < 0:
        errors.append(f"{where}: 'pause_ms' must be a non-negative integer")
    return errors


def _validate_metadata(entry: dict[str, Any], where: str) -> list[str]:
    """persona, scenario, severity and seed: required for every case in cases.yaml."""
    errors = []
    personas = {p["id"] for p in load_personas()}
    if entry.get("persona") not in personas:
        errors.append(f"{where}: 'persona' must be one of {sorted(personas)} (cases/personas.yaml)")
    if entry.get("scenario") not in SCENARIOS:
        errors.append(f"{where}: 'scenario' must be one of {SCENARIOS}")
    if entry.get("severity") not in SEVERITIES:
        errors.append(f"{where}: 'severity' must be one of {SEVERITIES}")
    seed = entry.get("seed")
    if not isinstance(seed, int) or isinstance(seed, bool) or seed < 0:
        errors.append(f"{where}: 'seed' must be a non-negative integer")
    return errors


def _validate_turns(turns: Any, where: str) -> list[str]:
    if not isinstance(turns, list) or not turns:
        return [f"{where}: 'caller_turns' must be a non-empty list"]
    errors: list[str] = []
    for n, turn in enumerate(turns, start=1):
        if not isinstance(turn, dict) or set(turn) != set(CallerTurn.__dataclass_fields__):
            errors.append(f"{where} turn {n}: needs exactly caller_text and caller_text_roman")
            continue
        if not all(map(_non_empty_str, turn.values())):
            errors.append(f"{where} turn {n}: caller_text and caller_text_roman must be non-empty")
        elif LATIN.search(turn["caller_text"]):
            errors.append(f"{where} turn {n}: caller_text must be Devanagari only (no Roman letters)")
    return errors


def _non_empty_str(value: Any) -> bool:
    return isinstance(value, str) and bool(value.strip())


if __name__ == "__main__":
    cases = load_cases()
    print(f"{len(cases)} valid cases: {dict(Counter(c.category for c in cases))}")
    for c in cases:
        flags = " [noise]" * c.noise + f" [pause {c.pause_ms}ms]" * bool(c.pause_ms)
        print(f"  {c.id:<3} {c.language:<8} {len(c.caller_turns)} turns  {c.title}{flags}")
