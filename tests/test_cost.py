from evaluators.cost import estimate_cost, score_cost

CONFIG = {
    "gate": {"cost": {"budget_usd_per_turn": 0.001, "max_turn_ratio": 1.5}},
    "pricing": {"reference_model": "m", "usd_per_1m_tokens": {"m": {"input": 1.0, "output": 4.0}}},
}


def _call(n_turns: int, n_caller_turns: int, tokens_in: int, tokens_out: int) -> dict:
    turns = [{"turn": i, "tokens": {"input": tokens_in, "output": tokens_out}} for i in range(n_turns)]
    return {"case": {"id": "X1", "caller_turns": [{}] * n_caller_turns}, "turns": turns}


def _judge(task_completion: int) -> dict:
    return {"rubric": {"task_completion": {"score": task_completion, "reason": "slot not booked"}}}


def test_estimate_cost_uses_per_million_prices() -> None:
    assert estimate_cost(1_000_000, 250_000, CONFIG["pricing"]) == ("m", 2.0)


def test_cheap_completed_call_scores_100() -> None:
    r = score_cost(_call(5, 4, 500, 50), _judge(2), CONFIG)  # $0.0007/turn
    assert r["cost_score"] == 100 and r["call_status"] == "completed"
    assert r["cost_per_successful_call_usd"] == r["cost_usd"] == 0.0035
    assert r["turns_over_expected"] is False and r["reasons"] == []


def test_failed_long_expensive_call_loses_points() -> None:
    r = score_cost(_call(9, 4, 1000, 100), _judge(1), CONFIG)  # $0.0014/turn: 40% over budget
    assert r["call_status"] == "failed call" and r["cost_per_successful_call_usd"] is None
    assert r["turns_over_expected"] is True  # 9 > 1.5 x 5
    assert r["cost_score"] == 100 - 20 - 30 - 20
    assert len(r["reasons"]) == 3
