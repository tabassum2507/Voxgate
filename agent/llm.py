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
_no_fallback_roles: set[str] = set()  # roles that must fail rather than switch models
_pinned: dict[str, tuple[str, str]] = {}  # role -> the one (provider, model) it must use
_usage: dict[str, dict[str, int]] = {}  # role -> token totals since reset_usage()

# gpt-oss on Groq sometimes returns its reply as a tool call and Groq rejects it with a
# 400 "Tool choice is none, but model called a tool" (code tool_use_failed). We send no
# tools, say so in every system message, and retry such a turn once on the same model.
TOOL_USE_FAILED = "tool_use_failed"
NO_TOOLS_LINE = "You have no tools. Reply only with plain text."
DEFAULT_TEMPERATURE = 0.3
# agent.agent.CALL_START: opens every call as a user message; it is not a caller answer.
CALL_START_MARK = "(The call has connected. Greet the caller and begin.)"


def set_fallback(role: str, enabled: bool) -> None:
    """Turn a role's fallback models on or off (e.g. `harness.runner --no-fallback`).

    Off: only the configured model is used. Busy errors are still retried on that
    model (waiting as long as the provider asks, within the time budget), and then
    the call fails with AllModelsBusyError instead of switching models.
    """
    if role not in ROLES:
        raise ValueError(f"Unknown role '{role}'. Use one of {ROLES}.")
    if enabled:
        _no_fallback_roles.discard(role)
    else:
        _no_fallback_roles.add(role)


def pin_model(role: str, pair: tuple[str, str] | None) -> None:
    """Use exactly this (provider, model) for a role, with no fallback; None unpins.

    Used by evaluators.score_run so one run is judged by a single model.
    """
    if role not in ROLES:
        raise ValueError(f"Unknown role '{role}'. Use one of {ROLES}.")
    if pair is None:
        _pinned.pop(role, None)
    else:
        _pinned[role] = pair


def reset_usage(role: str) -> None:
    _usage[role] = {"calls": 0, "input": 0, "output": 0, "capped": 0}


def usage_totals(role: str) -> dict[str, int]:
    """Token totals for a role since reset_usage(role): calls, input, output, capped replies."""
    return dict(_usage.get(role) or {"calls": 0, "input": 0, "output": 0, "capped": 0})


def _record_usage(role: str, result: dict[str, Any]) -> None:
    u = _usage.setdefault(role, {"calls": 0, "input": 0, "output": 0, "capped": 0})
    u["calls"] += 1
    u["input"] += result["input_tokens"]
    u["output"] += result["output_tokens"]
    result["truncated"] = bool(result.get("capped"))  # reply stopped at max_tokens
    u["capped"] += result["truncated"]
    capped = "  [TRUNCATED: hit max_tokens, reply may be cut]" if result["truncated"] else ""
    print(f"[tokens] {role} {result['model_used']}: in {result['input_tokens']} out {result['output_tokens']}"
          f" (run total in {u['input']} out {u['output']}){capped}", file=sys.stderr)


def role_settings(role: str) -> dict[str, Any]:
    """The settings that shape a role's replies; the runner saves the agent's in run.json
    so runs of different prompt versions can be checked for the same settings."""
    cfg = load_role_config(role)
    chain = model_chain(role)
    return {
        "provider": chain[0][0],
        "model": chain[0][1],
        "reasoning_effort": cfg.get("reasoning_effort") or {},
        "max_tokens": cfg.get("max_tokens"),
        "history_max_messages": cfg.get("history_max_messages"),
        "temperature": cfg.get("temperature", DEFAULT_TEMPERATURE),
    }


def trim_history(messages: list[dict[str, str]], keep: int | None) -> tuple[list[dict[str, str]], str | None]:
    """Keep the last `keep` messages; earlier caller answers become one summary line.

    If the last `keep` start with an agent message, one more message is kept so the
    window starts with the caller (some providers require a user message first).
    The summary costs no LLM call: it is the caller's own earlier answers, on one line.
    """
    if not keep or len(messages) <= keep:
        return messages, None
    start = len(messages) - keep
    if messages[start]["role"] != "user":
        start -= 1
    answers = [" ".join(m["content"].split()) for m in messages[:start]
               if m["role"] == "user" and m["content"].strip() and m["content"] != CALL_START_MARK]
    summary = ("Details the caller already gave earlier in this call (oldest first): " + " | ".join(answers)
               if answers else None)
    return messages[start:], summary


class ModelBusyError(Exception):
    """A provider call failed in a way worth retrying (503, 429, timeout)."""

    def __init__(self, reason: str, retry_after: float | None = None) -> None:
        super().__init__(reason)
        self.reason = reason  # e.g. "503", "429", "timeout"
        self.retry_after = retry_after  # seconds the provider asked us to wait, if it said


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
    temperature: float | None = None,
    json_mode: bool = False,
    seed: int | None = None,
) -> dict[str, Any]:
    """Send a chat using the provider and models configured for `role`.

    seed: fixed sampling seed (each test case has one), so re-runs are repeatable.

    messages: [{"role": "user" | "assistant", "content": "..."}]
    Returns {"text", "input_tokens", "output_tokens", "latency_ms", "model_used",
    "provider_used", "retries", "tool_retries", "wait_ms", "truncated"}, plus "json" (parsed
    dict/list, or None if parsing failed) when json_mode is True.
      latency_ms:   the successful API call only.
      retries:      failed attempts before it (same-model retries + fallbacks).
      tool_retries: how many of those were a tool_use_failed turn retried on the same model.
      wait_ms:      everything else: rate-limit pause, failed attempts, backoff sleeps.
      truncated:    True if the reply stopped at max_tokens (it may be cut mid-sentence).
    Raises AllModelsBusyError if nothing answers within total_timeout_seconds.
    """
    cfg = load_role_config(role)
    if seed is not None:
        cfg = {**cfg, "seed": seed}
    chain = model_chain(role)
    if role in _pinned:
        chain = [_pinned[role]]
    elif role in _no_fallback_roles:
        chain = chain[:1]
    if temperature is None:
        temperature = cfg.get("temperature", DEFAULT_TEMPERATURE)
    messages, summary = trim_history(messages, cfg.get("history_max_messages"))
    if summary:
        system = f"{system}\n\n{summary}" if system else summary
    system = f"{system}\n\n{NO_TOOLS_LINE}" if system else NO_TOOLS_LINE
    if json_mode:
        system = _add_json_instruction(system)

    start = time.perf_counter()
    failed: list[str] = []
    tool_retries: list[str] = []
    result = _call_with_fallback(cfg, chain, messages, system, temperature, json_mode, failed, tool_retries)
    total_ms = round((time.perf_counter() - start) * 1000)

    result["retries"] = len(failed)
    result["tool_retries"] = len(tool_retries)
    result["wait_ms"] = max(0, total_ms - result["latency_ms"])
    if json_mode:
        result["json"] = parse_json(result["text"])
    _record_usage(role, result)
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
    tool_retries: list[str],
) -> dict[str, Any]:
    """Walk the (provider, model) chain. Appends each failed attempt to `failed`."""
    deadline = time.monotonic() + cfg.get("total_timeout_seconds", 60)
    failures: list[str] = []

    for i, (provider, model) in enumerate(chain):
        _wait_for_rate_limit(provider, cfg["request_delay_seconds"])
        try:
            result = _try_model(
                cfg, provider, deadline, messages, model, system, temperature, json_mode, failed, tool_retries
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
    tool_retries: list[str],
) -> dict[str, Any]:
    """Call one model with a few quick retries, inside its time budget.

    A tool_use_failed reply gets exactly one immediate retry on the same model (it does
    not use up a quick retry). If it happens again, this model is given up on: the
    caller falls back to the next model if fallbacks are allowed, or fails.
    """
    call = PROVIDERS[provider]
    min_timeout = MIN_REQUEST_TIMEOUT_S.get(provider, 1)
    model_deadline = min(deadline, time.monotonic() + cfg.get("model_budget_seconds", 20))
    retries = cfg.get("quick_retries", 2)
    delay = cfg.get("retry_delay_seconds", 1)
    attempt = 0
    tool_retried = False

    while True:
        timeout = min(cfg.get("request_timeout_seconds", 15), model_deadline - time.monotonic())
        if timeout < min_timeout:  # not enough budget left for another request
            raise ModelBusyError("timeout")
        try:
            return call(messages, model, system, temperature, json_mode, timeout, cfg)
        except ModelBusyError as e:
            failed.append(f"{model} ({e.reason})")
            if e.reason == TOOL_USE_FAILED:
                if tool_retried:
                    raise
                tool_retried = True
                tool_retries.append(model)
                print(f"{provider}:{model} replied with a tool call (tool_use_failed) -> retrying once",
                      file=sys.stderr)
                continue
            # Wait as long as the provider asked (e.g. a tokens-per-minute reset), if it fits.
            wait = max(delay * 2**attempt, e.retry_after or 0)
            if attempt == retries or time.monotonic() + wait + min_timeout >= model_deadline:
                raise
            if e.retry_after:
                print(f"{provider}:{model} rate-limited, waiting {wait:.0f}s as asked", file=sys.stderr)
            time.sleep(wait)
            attempt += 1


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
        seed=cfg.get("seed"),
        max_output_tokens=cfg.get("max_tokens"),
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
    finish = str(resp.candidates[0].finish_reason) if resp.candidates else ""
    return {
        "capped": "MAX_TOKENS" in finish,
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
    # Per model, because the allowed values differ (gpt-oss: low/medium/high, qwen: none/default).
    effort = (cfg.get("reasoning_effort") or {}).get(model)
    if effort:
        extra["reasoning_effort"] = effort
    if cfg.get("max_tokens"):
        # Includes gpt-oss reasoning tokens, which count against the quota too.
        extra["max_completion_tokens"] = cfg["max_tokens"]
    if cfg.get("seed") is not None:
        extra["seed"] = cfg["seed"]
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
            raise ModelBusyError(str(e.status_code), _retry_after(e.response.headers)) from e
        if _groq_error_code(e) == TOOL_USE_FAILED:
            # A sampling glitch, not a bad request: retried once on the same model (_try_model).
            raise ModelBusyError(TOOL_USE_FAILED) from e
        raise
    latency_ms = round((time.perf_counter() - start) * 1000)

    usage = resp.usage
    return {
        "capped": getattr(resp.choices[0], "finish_reason", None) == "length",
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


def _groq_error_code(e: Any) -> str | None:
    """The 'code' field of a Groq error body, e.g. 'tool_use_failed'."""
    body = getattr(e, "body", None)
    if isinstance(body, dict):
        inner = body.get("error", body)
        if isinstance(inner, dict):
            return inner.get("code")
    return None


def _retry_after(headers: Any) -> float | None:
    """Seconds to wait from a 429's retry-after header (Groq sends plain seconds)."""
    try:
        return float(headers.get("retry-after")) + 0.5
    except (TypeError, ValueError):
        return None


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
            options={"temperature": temperature,
                     **({"num_predict": cfg["max_tokens"]} if cfg.get("max_tokens") else {}),
                     **({"seed": cfg["seed"]} if cfg.get("seed") is not None else {})},
            format="json" if json_mode else None,
        )
    except ollama.ResponseError as e:
        if e.status_code == 429 or e.status_code >= 500:
            raise ModelBusyError(str(e.status_code)) from e
        raise
    latency_ms = round((time.perf_counter() - start) * 1000)

    return {
        "capped": resp.get("done_reason") == "length",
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
