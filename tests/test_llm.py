import os

import pytest
from dotenv import load_dotenv

from agent.llm import ROOT, chat, load_llm_config, parse_json

load_dotenv(ROOT / ".env")
CFG = load_llm_config()
NO_KEY = CFG["provider"] == "gemini" and not os.getenv("GEMINI_API_KEY")


def test_parse_json_handles_fences_and_junk() -> None:
    assert parse_json('```json\n{"a": 1}\n```') == {"a": 1}
    assert parse_json('Sure! {"a": 1} hope that helps') == {"a": 1}
    assert parse_json("not json") is None


@pytest.mark.skipif(NO_KEY, reason="GEMINI_API_KEY not set")
def test_chat_says_hi_in_hindi() -> None:
    result = chat([{"role": "user", "content": "Say hi in Hindi"}], CFG["agent_model"])
    print(result)
    assert result["text"].strip()
    assert result["output_tokens"] > 0
    assert result["latency_ms"] > 0
