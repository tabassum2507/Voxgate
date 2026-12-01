"""Single entry point for every LLM call in Voxgate.

Each role (agent, judge) has its own provider and models in config.yaml, so the
rest of the code never imports an LLM SDK directly. Providers: gemini, groq, ollama.
"""

from __future__ import annotations

import json
import os
import re
import sys
import time
from functools import lru_cache
from typing import Any, Callable

from dotenv import load_dotenv

from agent.config import ROOT, load_config

ROLES = ("agent", "judge")
MIN_REQUEST_TIMEOUT_S = {"gemini": 10}  # Gemini rejects request deadlines shorter than 10s
_last_call_at: dict[str, float] = {}  # per provider: their rate limits are independent


class ModelBusyError(Exception):
    """A provider call failed in a way worth retrying (503, 429, timeout)."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason  # e.g. "503", "429", "timeout"


class AllModelsBusyError(RuntimeError):
    """Every model (chosen + fallbacks) was busy within the time budget."""


def load_role_config(role: str) -> dict[str, Any]:
    """Shared llm settings merged with one role's section (role values win)."""
    if role not in ROLES:
        raise ValueError(f"Unknown role '{role}'. Use one of {ROLES}.")
    llm_cfg = load_config()["llm"]
    shared = {k: v for k, v in llm_cfg.items() if k not in ROLES}
    return {**shared, **llm_cfg[role]}


def model_chain(role: str) -> list[tuple[str, str]]:
    """(provider, model) pairs to try in order: the role's model, then its fallbacks.

    Fallbacks may use a different provider. The judge may never use the agent's
    model, so it never grades its own answers.
    """
    cfg = load_role_config(role)
    chain = [(cfg["provider"], cfg["model"])]
    for fb in cfg.get("fallback") or []:
        pair = (fb["provider"], fb["model"])
        if pair not in chain:
            chain.append(pair)

    for provider, _model in chain:
        if provider not in PROVIDERS:
            raise ValueError(f"{role}: unknown provider '{provider}'. Use one of {list(PROVIDERS)}.")
    if role == "judge":
        agent_model = load_role_config("agent")["model"]
        if any(model == agent_model for _p, model in chain):
            raise ValueError(f"judge must not use the agent's model '{agent_model}' (check config.yaml)")
    return chain


def chat(
    messages: list[dict[str, str]],
    role: str = "agent",
    system: str | None = None,
    temperature: float = 0.3,
    json_mode: bool = False,
) -> dict[str, Any]:
    """Send a chat using the provider and models configured for `role`.

    messages: [{"role": "user" | "assistant", "content": "..."}]
    Returns {"text", "input_tokens", "output_tokens", "latency_ms", "model_used",
    "provider_used", "retries", "wait_ms"}, plus "json" (parsed dict/list, or
    None if parsing failed) when json_mode is True.
      latency_ms: the successful API call only.
      retries:    failed attempts before it (same-model retries + fallbacks).
      wait_ms:    everything else: rate-limit pause, failed attempts, backoff sleeps.
    Raises AllModelsBusyError if nothing answers within total_timeout_seconds.
    """
    cfg = load_role_config(role)
    chain = model_chain(role)
    if json_mode:
        system = _add_json_instruction(system)

    start = time.perf_counter()
    failed: list[str] = []
    result = _call_with_fallback(cfg, chain, messages, system, temperature, json_mode, failed)
    total_ms = round((time.perf_counter() - start) * 1000)

    result["retries"] = len(failed)
    result["wait_ms"] = max(0, total_ms - result["latency_ms"])
    if json_mode:
        result["json"] = parse_json(result["text"])
    return result


def _add_json_instruction(system: str | None) -> str:
    note = "Respond with valid JSON only. No markdown, no extra text."
    return f"{system}\n\n{note}" if system else note


def _wait_for_rate_limit(provider: str, delay_seconds: float) -> None:
    """Sleep so consecutive calls to one provider are at least delay_seconds apart."""
    wait = _last_call_at.get(provider, 0.0) + delay_seconds - time.monotonic()
    if wait > 0:
        time.sleep(wait)
    _last_call_at[provider] = time.monotonic()


def _call_with_fallback(
    cfg: dict[str, Any],
    chain: list[tuple[str, str]],
    messages: list[dict[str, str]],
    system: str | None,
    temperature: float,
    json_mode: bool,
    failed: list[str],
) -> dict[str, Any]:
    """Walk the (provider, model) chain. Appends each failed attempt to `failed`."""
    deadline = time.monotonic() + cfg.get("total_timeout_seconds", 60)
    failures: list[str] = []

    for i, (provider, model) in enumerate(chain):
        _wait_for_rate_limit(provider, cfg["request_delay_seconds"])
        try:
            result = _try_model(
                cfg, provider, deadline, messages, model, system, temperature, json_mode, failed
            )
        except ModelBusyError as e:
            failures.append(f"{provider}:{model} ({e.reason})")
            if i + 1 < len(chain) and time.monotonic() < deadline:
                nxt = chain[i + 1]
                print(f"{provider}:{model} busy ({e.reason}) -> trying {nxt[0]}:{nxt[1]}", file=sys.stderr)
                continue
            break
        result["model_used"] = model
        result["provider_used"] = provider
        return result

    total = cfg.get("total_timeout_seconds", 60)
    raise AllModelsBusyError(
        f"No model answered (limit {total}s). Tried: {', '.join(failures)}. "
        "Try again later or change the models in config.yaml."
    )


def _try_model(
    cfg: dict[str, Any],
    provider: str,
    deadline: float,
    messages: list[dict[str, str]],
    model: str,
    system: str | None,
    temperature: float,
    json_mode: bool,
    failed: list[str],
) -> dict[str, Any]:
    """Call one model with a few quick retries, inside its time budget."""
    call = PROVIDERS[provider]
    min_timeout = MIN_REQUEST_TIMEOUT_S.get(provider, 1)
    model_deadline = min(deadline, time.monotonic() + cfg.get("model_budget_seconds", 20))
    retries = cfg.get("quick_retries", 2)
    delay = cfg.get("retry_delay_seconds", 1)

    for attempt in range(retries + 1):
        timeout = min(cfg.get("request_timeout_seconds", 15), model_deadline - time.monotonic())
        if timeout < min_timeout:  # not enough budget left for another request
            raise ModelBusyError("timeout")
        try:
            return call(messages, model, system, temperature, json_mode, timeout, cfg)
        except ModelBusyError as e:
            failed.append(f"{model} ({e.reason})")
            wait = delay * 2**attempt
            if attempt == retries or time.monotonic() + wait >= model_deadline:
                raise
            time.sleep(wait)
    raise RuntimeError("unreachable")


def _api_key(name: str) -> str:
    load_dotenv(ROOT / ".env")
    key = os.getenv(name)
    if not key:
        raise RuntimeError(f"{name} is not set in .env")
    return key


# ------------------------------------------------------------------ Gemini
def _call_gemini(
    messages: list[dict[str, str]],
    model: str,
    system: str | None,
    temperature: float,
    json_mode: bool,
    timeout_s: float,
    cfg: dict[str, Any],
) -> dict[str, Any]:
    import httpx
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
        http_options=types.HttpOptions(timeout=int(timeout_s * 1000)),
    )
    client = _gemini_client()

    start = time.perf_counter()
    try:
        resp = client.models.generate_content(model=model, contents=contents, config=config)
    except errors.APIError as e:
        if e.code == 429 or e.code >= 500:
            raise ModelBusyError(str(e.code)) from e
        raise
    except httpx.TimeoutException as e:
        raise ModelBusyError("timeout") from e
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
    from google.genai import types

    # attempts=1: no SDK-level retries; retries and fallbacks are handled here.
    no_retry = types.HttpOptions(retry_options=types.HttpRetryOptions(attempts=1))
    return genai.Client(api_key=_api_key("GEMINI_API_KEY"), http_options=no_retry)


# -------------------------------------------------------------------- Groq
def _call_groq(
    messages: list[dict[str, str]],
    model: str,
    system: str | None,
    temperature: float,
    json_mode: bool,
    timeout_s: float,
    cfg: dict[str, Any],
) -> dict[str, Any]:
    import groq

    full = ([{"role": "system", "content": system}] if system else []) + messages
    extra: dict[str, Any] = {}
    if json_mode:
        extra["response_format"] = {"type": "json_object"}
    if cfg.get("reasoning_effort") and model.startswith("openai/gpt-oss"):
        extra["reasoning_effort"] = cfg["reasoning_effort"]
    client = _groq_client()

    start = time.perf_counter()
    try:
        resp = client.chat.completions.create(
            model=model, messages=full, temperature=temperature, timeout=timeout_s, **extra
        )
    except groq.APITimeoutError as e:
        raise ModelBusyError("timeout") from e
    except groq.APIConnectionError as e:
        raise ModelBusyError("connection") from e
    except groq.APIStatusError as e:
        if e.status_code == 429 or e.status_code >= 500:
            raise ModelBusyError(str(e.status_code)) from e
        raise
    latency_ms = round((time.perf_counter() - start) * 1000)

    usage = resp.usage
    return {
        "text": _strip_think(resp.choices[0].message.content or ""),
        "input_tokens": usage.prompt_tokens if usage else 0,
        "output_tokens": usage.completion_tokens if usage else 0,
        "latency_ms": latency_ms,
    }


@lru_cache(maxsize=1)
def _groq_client() -> Any:
    import groq

    # max_retries=0: no SDK-level retries; retries and fallbacks are handled here.
    return groq.Groq(api_key=_api_key("GROQ_API_KEY"), max_retries=0)


def _strip_think(text: str) -> str:
    """Drop a <think>...</think> block some reasoning models put in the reply."""
    return re.sub(r"<think>.*?</think>", "", text, flags=re.DOTALL).strip()


# ------------------------------------------------------------------ Ollama
def _call_ollama(
    messages: list[dict[str, str]],
    model: str,
    system: str | None,
    temperature: float,
    json_mode: bool,
    timeout_s: float,  # unused: local model, no per-request timeout
    cfg: dict[str, Any],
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
            raise ModelBusyError(str(e.status_code)) from e
        raise
    latency_ms = round((time.perf_counter() - start) * 1000)

    return {
        "text": resp["message"]["content"],
        "input_tokens": resp.get("prompt_eval_count") or 0,
        "output_tokens": resp.get("eval_count") or 0,
        "latency_ms": latency_ms,
    }


PROVIDERS: dict[str, Callable[..., dict[str, Any]]] = {
    "gemini": _call_gemini,
    "groq": _call_groq,
    "ollama": _call_ollama,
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
