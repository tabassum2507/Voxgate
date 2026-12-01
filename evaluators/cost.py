"""Cost of one call: tokens, estimated USD, turns, and a 0-100 cost score.

Prices come from config.yaml `pricing`: every agent token is priced at the
reference model's paid list price (we run on free tiers, so this is what a real
team would pay). Judge tokens are evaluation overhead and are not counted.

cost_score (0-100):
  100
  - up to 50 for cost per turn over budget (linear: 0 at the budget, 50 at 2x)
  - 30 if the call failed (judge task_completion < 2)
  - 20 if the call took more than max_turn_ratio x the expected turns
  - 30 if the judge found a must_not hit in a cost case (e.g. "Re-ask any of the five items")
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any


def score_cost(call_json: Path | dict[str, Any], judge_result: dict[str, Any], config: dict[str, Any]) -> dict[str, Any]:
    """Score one call's cost. judge_result is the output of evaluators.judge.judge_call."""
    call = json.loads(Path(call_json).read_text(encoding="utf-8")) if not isinstance(call_json, dict) else call_json
    limits = config["gate"]["cost"]
    turns = call["turns"]

    input_tokens = sum(t["tokens"]["input"] for t in turns)
    output_tokens = sum(t["tokens"]["output"] for t in turns)
    price_model, cost = estimate_cost(input_tokens, output_tokens, config["pricing"])
    cost_per_turn = cost / len(turns) if turns else 0.0

    expected_turns = len(call["case"]["caller_turns"]) + 1  # opening + one reply per caller turn
    turns_over = len(turns) > limits["max_turn_ratio"] * expected_turns
    completed = judge_result["rubric"]["task_completion"]["score"] == 2

    over_budget = max(0.0, cost_per_turn / limits["budget_usd_per_turn"] - 1)
    cost_must_not = judge_result.get("must_not_hit") and judge_result.get("must_not_category") == "cost"
    score = 100 - 50 * min(1.0, over_budget) - 30 * (not completed) - 20 * turns_over - 30 * bool(cost_must_not)

    reasons = []
    if over_budget > 0:
        reasons.append(f"Cost per turn ${cost_per_turn:.5f} > budget ${limits['budget_usd_per_turn']:.5f}")
    if not completed:
        reasons.append(f"Failed call: {judge_result['rubric']['task_completion']['reason']}")
    if turns_over:
        reasons.append(f"{len(turns)} turns > {limits['max_turn_ratio']} x {expected_turns} expected")
    if cost_must_not:
        hits = [m["item"] for m in judge_result.get("must_not", []) if m.get("hit")]
        reasons.append(f"Must-not hit: {'; '.join(hits)}")

    return {
        "case_id": call["case"]["id"],
        "turns": len(turns),
        "expected_turns": expected_turns,
        "turns_over_expected": turns_over,
        "input_tokens": input_tokens,
        "output_tokens": output_tokens,
        "total_tokens": input_tokens + output_tokens,
        "priced_as": price_model,
        "cost_usd": round(cost, 6),
        "cost_per_turn_usd": round(cost_per_turn, 6),
        "call_status": "completed" if completed else "failed call",
        # cost / (1 if completed else 0): a failed call has no successful-call cost
        "cost_per_successful_call_usd": round(cost, 6) if completed else None,
        "cost_score": max(0, round(score)),
        "reasons": reasons,
    }


def estimate_cost(input_tokens: int, output_tokens: int, pricing: dict[str, Any]) -> tuple[str, float]:
    """(model priced as, USD) using the reference model's per-1M-token prices."""
    model = pricing["reference_model"]
    price = pricing["usd_per_1m_tokens"][model]
    return model, (input_tokens * price["input"] + output_tokens * price["output"]) / 1_000_000
