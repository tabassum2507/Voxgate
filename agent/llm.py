"""Single entry point for every LLM call in Voxgate.

The provider (gemini or ollama) is chosen in config.yaml, so the rest of the
code never imports an LLM SDK directly.
"""

from __future__ import annotations

import json
import os
import re
import time
from functools import lru_cache
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

from agent.config import ROOT, load_config

_last_call_at: float = 0.0


class RateLimitError(Exception):
    """Raised by a provider call when the request should be retried."""


def load_llm_config() -> dict[str, Any]:
    """The llm section of config.yaml."""
    return load_config()["llm"]


def chat(
    messages: list[dict[str, str]],
    model: str,
    system: str | None = None,
    temperature: float = 0.3,
    json_mode: bool = False,
) -> dict[str, Any]:
    """Send a chat to the configured provider.

    messages: [{"role": "user" | "assistant", "content": "..."}]
    Returns {"text", "input_tokens", "output_tokens", "latency_ms"}, plus
    "json" (parsed dict/list, or None if parsing failed) when json_mode is True.
    """
    cfg = load_llm_config()
    if json_mode:
        system = _add_json_instruction(system)

    _wait_for_rate_limit(cfg["request_delay_seconds"])
    result = _call_with_retry(cfg, messages, model, system, temperature, json_mode)

    if json_mode:
        result["json"] = parse_json(result["text"])
    return result


def _add_json_instruction(system: str | None) -> str:
    note = "Respond with valid JSON only. No markdown, no extra text."
    return f"{system}\n\n{note}" if system else note


def _wait_for_rate_limit(delay_seconds: float) -> None:
    """Sleep so consecutive calls are at least delay_seconds apart."""
    global _last_call_at
    wait = _last_call_at + delay_seconds - time.monotonic()
    if wait > 0:
        time.sleep(wait)
    _last_call_at = time.monotonic()


def _call_with_retry(
    cfg: dict[str, Any],
    messages: list[dict[str, str]],
    model: str,
    system: str | None,
    temperature: float,
    json_mode: bool,
) -> dict[str, Any]:
    call = _call_gemini if cfg["provider"] == "gemini" else _call_ollama
    max_retries = cfg.get("max_retries", 3)
    backoff = cfg.get("backoff_seconds", 2)

    for attempt in range(max_retries + 1):
        try:
            return call(messages, model, system, temperature, json_mode)
        except RateLimitError:
            if attempt == max_retries:
                raise
            time.sleep(backoff * 2**attempt)
    raise RuntimeError("unreachable")


def _call_gemini(
    messages: list[dict[str, str]],
    model: str,
    system: str | None,
    temperature: float,
    json_mode: bool,
) -> dict[str, Any]:
    from google.genai import errors, types

    contents = [
        types.Content(
            role="model" if m["role"] == "assistant" else "user",
            parts=[types.Part(text=m["content"])],
        )
        for m in messages
    ]
    config = types.GenerateContentConfig(
        system_instruction=system,
        temperature=temperature,
        response_mime_type="application/json" if json_mode else None,
    )

    start = time.perf_counter()
    try:
        resp = _gemini_client().models.generate_content(
            model=model, contents=contents, config=config
        )
    except errors.APIError as e:
        if e.code == 429 or e.code >= 500:
            raise RateLimitError(str(e)) from e
        raise
    latency_ms = round((time.perf_counter() - start) * 1000)

    usage = resp.usage_metadata
    return {
        "text": resp.text or "",
        "input_tokens": (usage.prompt_token_count or 0) if usage else 0,
        "output_tokens": (usage.candidates_token_count or 0) if usage else 0,
        "latency_ms": latency_ms,
    }


@lru_cache(maxsize=1)
def _gemini_client() -> Any:
    from google import genai

    load_dotenv(ROOT / ".env")
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY is not set in .env")
    return genai.Client(api_key=api_key)


def _call_ollama(
    messages: list[dict[str, str]],
    model: str,
    system: str | None,
    temperature: float,
    json_mode: bool,
) -> dict[str, Any]:
    import ollama

    full = ([{"role": "system", "content": system}] if system else []) + messages
    start = time.perf_counter()
    try:
        resp = ollama.chat(
            model=model,
            messages=full,
            options={"temperature": temperature},
            format="json" if json_mode else None,
        )
    except ollama.ResponseError as e:
        if e.status_code == 429 or e.status_code >= 500:
            raise RateLimitError(str(e)) from e
        raise
    latency_ms = round((time.perf_counter() - start) * 1000)

    return {
        "text": resp["message"]["content"],
        "input_tokens": resp.get("prompt_eval_count") or 0,
        "output_tokens": resp.get("eval_count") or 0,
        "latency_ms": latency_ms,
    }


def parse_json(text: str) -> Any | None:
    """Parse JSON from model output, tolerating ``` fences and stray text."""
    cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip())
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        pass
    match = re.search(r"(\{.*\}|\[.*\])", cleaned, re.DOTALL)
    if match:
        try:
            return json.loads(match.group(1))
        except json.JSONDecodeError:
            return None
    return None
