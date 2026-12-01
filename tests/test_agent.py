from typing import Any

import pytest

from agent import llm, stt, tts
from agent.agent import CALL_START, VoiceAgent, load_prompt


def test_load_prompt_strips_comment_lines() -> None:
    prompt = load_prompt("v2_broken")
    assert not prompt.startswith("#")
    assert "Priya" in prompt


def test_unknown_version_raises() -> None:
    with pytest.raises(ValueError):
        load_prompt("v99_missing")


def test_respond_passes_prompt_and_starts_call(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[dict[str, Any]] = []

    def fake_chat(messages, role="agent", system=None, **kwargs):  # type: ignore[no-untyped-def]
        calls.append({"messages": messages, "system": system})
        return {"text": "Namaste!", "input_tokens": 10, "output_tokens": 2, "latency_ms": 5}

    monkeypatch.setattr(llm, "chat", fake_chat)
    agent = VoiceAgent("v1_good")
    result = agent.respond([])

    assert result["text"] == "Namaste!"
    assert calls[0]["system"] == load_prompt("v1_good")
    assert calls[0]["messages"][0]["content"] == CALL_START

    agent.respond([{"role": "assistant", "content": "Namaste!"}, {"role": "user", "content": "Hi"}])
    assert calls[1]["messages"][0]["content"] == CALL_START
    assert len(calls[1]["messages"]) == 3


def test_voice_turn_times_each_step(monkeypatch: pytest.MonkeyPatch, tmp_path) -> None:  # type: ignore[no-untyped-def]
    seen: dict[str, Any] = {}

    def fake_chat(messages, role="agent", system=None, **kwargs):  # type: ignore[no-untyped-def]
        seen["messages"] = messages
        return {"text": "Kitne saal ka experience hai?", "input_tokens": 50, "output_tokens": 8, "latency_ms": 700}

    monkeypatch.setattr(stt, "transcribe", lambda path, language=None: {"text": "Hello ji", "latency_ms": 300})
    monkeypatch.setattr(tts, "speak", lambda text, out, voice: {"duration_ms": 2100, "latency_ms": 200})
    monkeypatch.setattr(llm, "chat", fake_chat)

    history = [{"role": "assistant", "content": "Namaste!"}]
    result = VoiceAgent("v1_good").voice_turn("caller.wav", history, reply_wav=tmp_path / "r.wav")

    assert result["heard_text"] == "Hello ji"
    assert result["reply_text"] == "Kitne saal ka experience hai?"
    assert result["response_delay_ms"] == 300 + 700 + 200
    assert result["reply_audio_ms"] == 2100
    assert result["tokens"] == {"input": 50, "output": 8}
    assert seen["messages"][-1] == {"role": "user", "content": "Hello ji"}
    assert len(history) == 1  # caller's history is not modified
