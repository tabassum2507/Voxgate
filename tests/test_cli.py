"""voxgate CLI wiring, with the heavy steps replaced by fakes."""

from typing import Any

import pytest

from voxgate import cli


@pytest.fixture
def steps(monkeypatch: pytest.MonkeyPatch) -> list[tuple]:
    calls: list[tuple] = []
    monkeypatch.setattr(cli, "resolve_run_id", lambda spec: {"latest": "old_run"}.get(spec, spec))
    monkeypatch.setattr(cli, "run_suite", lambda agent, cases, allow_fallback=True:
                        calls.append(("run_suite", agent, cases, allow_fallback)) or "new_run")
    monkeypatch.setattr(cli, "score_run", lambda run_id, fresh: calls.append(("score_run", run_id, fresh)) or [])
    monkeypatch.setattr(cli, "print_scores", lambda run_id, results: None)
    monkeypatch.setattr(cli, "print_decision", lambda result: None)

    def fake_decide(run_id: str, baseline: Any, use_saved_baseline: bool) -> dict[str, Any]:
        calls.append(("decide", run_id, baseline, use_saved_baseline))
        return {"decision": "REVIEW"}

    monkeypatch.setattr(cli, "decide", fake_decide)
    return calls


def test_run_resolves_baseline_before_running(steps: list[tuple]) -> None:
    code = cli.main(["run", "--agent", "v2_broken", "--baseline", "latest", "--cases", "Q1,S1", "--no-fallback"])
    assert code == 1  # REVIEW
    assert steps == [
        ("run_suite", "v2_broken", ["Q1", "S1"], False),
        ("score_run", "new_run", False),
        ("decide", "new_run", "old_run", False),  # "latest" = the run before this one
    ]


def test_replay_does_not_call_the_agent(steps: list[tuple]) -> None:
    cli.main(["replay", "--run", "abc", "--fresh"])
    assert [s[0] for s in steps] == ["score_run", "decide"]
    assert steps[0] == ("score_run", "abc", True)
    assert steps[1] == ("decide", "abc", None, True)  # default: saved baseline


def test_baseline_none_and_self_baseline(steps: list[tuple]) -> None:
    cli.main(["replay", "--run", "abc", "--baseline", "none"])
    cli.main(["replay", "--run", "abc", "--baseline", "abc"])
    assert steps[1] == ("decide", "abc", None, False)
    assert steps[3] == ("decide", "abc", None, False)  # never compared with itself
