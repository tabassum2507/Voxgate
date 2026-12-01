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
