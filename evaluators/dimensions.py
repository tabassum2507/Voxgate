"""The six evaluation dimensions for one scored call, from its saved scores (no AI calls).

Definitions, sources and the pass score live in evaluators/dimensions.yaml.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import yaml

DIMENSIONS_PATH = Path(__file__).resolve().parent / "dimensions.yaml"


def load_dimensions(path: Path = DIMENSIONS_PATH) -> dict[str, Any]:
    return yaml.safe_load(path.read_text(encoding="utf-8"))


def dimension_scores(scores: dict[str, Any], spec: dict[str, Any] | None = None) -> dict[str, dict[str, Any]]:
    """{dimension_id: {"score": 0-100 | None, "passed": bool | None, "sources": {source: 0-100 | None}}}.

    A source missing from the saved scores (e.g. a judge item added after the call was
    judged) is None and left out; a dimension with no sources at all is None ("not measured").
    """
    spec = spec or load_dimensions()
    out = {}
    for d in spec["dimensions"]:
        values = {src: _source_value(scores, src) for src in d["sources"]}
        present = [v for v in values.values() if v is not None]
        if not present:
            score = None
        elif d.get("combine") == "min":
            score = min(present)
        else:
            score = round(sum(present) / len(present), 1)
        out[d["id"]] = {
            "score": score,
            "passed": None if score is None else score >= spec["pass_score"],
            "sources": values,
        }
    return out


def _source_value(scores: dict[str, Any], source: str) -> float | None:
    kind, _, name = source.partition(":")
    if kind == "judge":
        item = ((scores.get("judge_full") or {}).get("rubric") or {}).get(name)
        return None if not item else item["score"] * 50
    if kind == "rule":
        value = (scores.get("audio_checks") or {}).get(name)
        return None if value is None else float(value)
    raise ValueError(f"Unknown dimension source '{source}' (use judge:<item> or rule:<field>)")
