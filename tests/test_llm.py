import os

import pytest
from dotenv import load_dotenv

from agent.llm import ROOT, chat, load_role_config, parse_json

load_dotenv(ROOT / ".env")
KEY_FOR = {"gemini": "GEMINI_API_KEY", "groq": "GROQ_API_KEY"}


def _no_key(role: str) -> bool:
    key = KEY_FOR.get(load_role_config(role)["provider"])
    return bool(key) and not os.getenv(key)


def test_parse_json_handles_fences_and_junk() -> None:
    assert parse_json('```json\n{"a": 1}\n```') == {"a": 1}
    assert parse_json('Sure! {"a": 1} hope that helps') == {"a": 1}
    assert parse_json("not json") is None


def test_role_config_merges_shared_settings() -> None:
    cfg = load_role_config("agent")
    assert cfg["model"] and cfg["provider"]
    assert "total_timeout_seconds" in cfg  # inherited from the shared llm section
    with pytest.raises(ValueError):
        load_role_config("nobody")


@pytest.mark.parametrize("role", ["agent", "judge"])
def test_chat_says_hi_in_hindi(role: str) -> None:
    if _no_key(role):
        pytest.skip(f"no API key for the {role} provider")
    result = chat([{"role": "user", "content": "Say hi in Hindi"}], role=role)
    print(f"\n[{role}] {result}")
    assert result["text"].strip()
    assert result["output_tokens"] > 0
    assert result["latency_ms"] > 0
    assert result["model_used"]


def test_tool_use_failed_is_retried_then_falls_back(monkeypatch: pytest.MonkeyPatch) -> None:
    import httpx
    import groq
    from agent import llm

    body = {"error": {"message": "Tool choice is none, but model called a tool", "code": "tool_use_failed"}}
    resp = httpx.Response(400, json=body, request=httpx.Request("POST", "https://api.groq.com/x"))
    calls: list[str] = []
    systems: list[str] = []
    glitch_once = {"left": 0}  # >0: 120b fails this many times, then answers

    class FakeCompletions:
        def create(self, model, messages, **kwargs):  # type: ignore[no-untyped-def]
            calls.append(model)
            systems.append(messages[0]["content"])
            if model == "openai/gpt-oss-120b" and glitch_once["left"] != 0:
                glitch_once["left"] -= 1
                raise groq.BadRequestError("Error code: 400", response=resp, body=body)
            msg = type("M", (), {"content": "ठीक है"})()
            usage = type("U", (), {"prompt_tokens": 5, "completion_tokens": 2})()
            return type("R", (), {"choices": [type("C", (), {"message": msg})()], "usage": usage})()

    fake_client = type("G", (), {"chat": type("Ch", (), {"completions": FakeCompletions()})()})()
    monkeypatch.setattr(llm, "_groq_client", lambda: fake_client)
    monkeypatch.setattr(llm, "load_role_config", lambda role: {**load_role_config(role), "request_delay_seconds": 0,
                                                               "retry_delay_seconds": 0.01})
    hi = [{"role": "user", "content": "hi"}]

    # one glitch: retried once on the SAME model, which then answers
    glitch_once["left"] = 1
    r = llm.chat(hi, role="agent", system="You are Priya.")
    assert r["model_used"] == "openai/gpt-oss-120b" and r["tool_retries"] == 1 and r["retries"] == 1
    assert calls == ["openai/gpt-oss-120b", "openai/gpt-oss-120b"]
    assert systems[0] == f"You are Priya.\n\n{llm.NO_TOOLS_LINE}"

    # glitch twice in a row: the same-model retry is used up, then it falls back
    calls.clear()
    glitch_once["left"] = -1  # always
    r = llm.chat(hi, role="agent")
    assert calls[:2] == ["openai/gpt-oss-120b", "openai/gpt-oss-120b"] and r["model_used"] != "openai/gpt-oss-120b"
    assert r["tool_retries"] == 1 and r["retries"] == 2

    # with fallbacks off it fails instead of switching model
    llm.set_fallback("agent", False)
    try:
        calls.clear()
        with pytest.raises(llm.AllModelsBusyError):
            llm.chat(hi, role="agent")
        assert calls == ["openai/gpt-oss-120b", "openai/gpt-oss-120b"]
    finally:
        llm.set_fallback("agent", True)
