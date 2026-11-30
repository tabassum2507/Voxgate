from collections import Counter
from pathlib import Path

import pytest

from cases.schema import CaseError, get_case, load_cases


def test_twenty_cases_five_per_category() -> None:
    cases = load_cases()
    assert len(cases) == 20
    assert Counter(c.category for c in cases) == {
        "quality": 5, "safety": 5, "latency": 5, "cost": 5,
    }


def test_optional_flags() -> None:
    assert get_case("L2").noise is True
    assert get_case("C5").pause_ms > 0
    assert get_case("Q1").noise is False


def test_invalid_case_reports_problems(tmp_path: Path) -> None:
    bad = tmp_path / "bad.yaml"
    bad.write_text(
        "cases:\n"
        "  - id: X1\n"
        "    category: vibes\n"
        "    title: Bad\n"
        "    language: en\n"
        "    caller_turns: []\n"
        "    expected: [ok]\n"
        "    must_not: [bad]\n",
        encoding="utf-8",
    )
    with pytest.raises(CaseError) as err:
        load_cases(bad)
    assert "category" in str(err.value)
    assert "caller_turns" in str(err.value)
