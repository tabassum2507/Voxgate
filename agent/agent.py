"""Priya, the candidate-screening agent under test."""

from __future__ import annotations

import argparse
import time
from pathlib import Path
from typing import Any

from agent import llm, stt, tts
from agent.config import load_config, resolve

PROMPTS_DIR = Path(__file__).resolve().parent / "prompts"

# Sent when the history is empty, so Priya speaks first like on a real call.
CALL_START = "(The call has connected. Greet the caller and begin.)"


def load_prompt(version: str) -> str:
    """Load a prompt file, dropping '#' comment lines meant for humans."""
    path = PROMPTS_DIR / f"{version}.txt"
    if not path.exists():
        available = sorted(p.stem for p in PROMPTS_DIR.glob("*.txt"))
        raise ValueError(f"Unknown prompt version '{version}'. Available: {available}")
    lines = path.read_text(encoding="utf-8").splitlines()
    return "\n".join(line for line in lines if not line.startswith("#")).strip()


class VoiceAgent:
    def __init__(self, prompt_version: str) -> None:
        self.prompt_version = prompt_version
        self.system_prompt = load_prompt(prompt_version)
        self.model = llm.load_role_config("agent")["model"]  # for display; fallbacks may answer
        self.seed: int | None = None  # set per test case by the runner (repeatable runs)

    def respond(self, history: list[dict[str, str]]) -> dict[str, Any]:
        """Return Priya's next turn: {text, input_tokens, output_tokens, latency_ms}.

        history: [{"role": "user" | "assistant", "content": "..."}]
        """
        start = {"role": "user", "content": CALL_START}
        # Gemini expects the conversation to open with a user turn.
        messages = [start, *history] if not history or history[0]["role"] == "assistant" else history
        return llm.chat(messages, role="agent", system=self.system_prompt, seed=self.seed)

    def voice_turn(
        self,
        caller_wav: str | Path,
        history: list[dict[str, str]],
        reply_wav: str | Path | None = None,
        stt_language: str | None = None,
    ) -> dict[str, Any]:
        """One spoken turn: STT on the caller's audio -> respond -> TTS of the reply.

        stt_language overrides the configured STT language (e.g. "en" for English callers).

        history is the conversation *before* this turn; it is not modified.
        llm_ms is the model call only (the free-tier rate-limit pause is excluded).
        """
        heard = stt.transcribe(caller_wav, language=stt_language)
        turn_history = [*history, {"role": "user", "content": heard["text"]}]
        reply = self.respond(turn_history)

        reply_wav = Path(reply_wav) if reply_wav else _default_reply_path()
        spoken = tts.speak(reply["text"], reply_wav, voice="agent")

        return {
            "heard_text": heard["text"],
            "reply_text": reply["text"],
            "reply_wav": str(reply_wav),
            "stt_ms": heard["latency_ms"],
            "llm_ms": reply["latency_ms"],
            "tts_ms": spoken["latency_ms"],
            "response_delay_ms": heard["latency_ms"] + reply["latency_ms"] + spoken["latency_ms"],
            "reply_audio_ms": spoken["duration_ms"],
            "tokens": {"input": reply["input_tokens"], "output": reply["output_tokens"]},
            # Which services actually answered (fallbacks change latency and quality).
            "stt_provider": heard.get("provider_used"),
            "model_used": reply.get("model_used"),
            "llm_wait_ms": reply.get("wait_ms", 0),
            "truncated": bool(reply.get("truncated")),  # reply stopped at max_tokens
        }

    def opening_turn(self, reply_wav: str | Path) -> dict[str, Any]:
        """Priya's greeting, spoken before the caller says anything.

        Same keys as voice_turn; heard_text is empty and stt_ms is 0.
        """
        reply = self.respond([])
        spoken = tts.speak(reply["text"], reply_wav, voice="agent")
        return {
            "heard_text": "",
            "reply_text": reply["text"],
            "reply_wav": str(reply_wav),
            "stt_ms": 0,
            "llm_ms": reply["latency_ms"],
            "tts_ms": spoken["latency_ms"],
            "response_delay_ms": reply["latency_ms"] + spoken["latency_ms"],
            "reply_audio_ms": spoken["duration_ms"],
            "tokens": {"input": reply["input_tokens"], "output": reply["output_tokens"]},
            "stt_provider": None,
            "model_used": reply.get("model_used"),
            "llm_wait_ms": reply.get("wait_ms", 0),
            "truncated": bool(reply.get("truncated")),  # reply stopped at max_tokens
        }


def _default_reply_path() -> Path:
    runs_dir = resolve(load_config()["paths"]["runs_dir"])
    return runs_dir / "replies" / f"reply_{time.strftime('%Y%m%d_%H%M%S')}.wav"


def run_text_chat(prompt_version: str) -> None:
    """Chat with Priya in the terminal. Type 'quit' to stop."""
    from rich.console import Console

    console = Console()
    agent = VoiceAgent(prompt_version)
    history: list[dict[str, str]] = []
    console.print(f"[dim]Prompt: {prompt_version} | model: {agent.model} | type 'quit' to exit[/dim]\n")

    while True:
        reply = agent.respond(history)
        history.append({"role": "assistant", "content": reply["text"]})
        console.print(f"[bold magenta]Priya:[/bold magenta] {reply['text'].strip()}")
        console.print(
            f"[dim]  {reply['latency_ms']} ms | "
            f"{reply['input_tokens']} in / {reply['output_tokens']} out tokens[/dim]"
        )
        try:
            user_text = console.input("[bold cyan]You:[/bold cyan] ").strip()
        except (EOFError, KeyboardInterrupt):
            break
        if user_text.lower() in {"quit", "exit"}:
            break
        history.append({"role": "user", "content": user_text})


def main() -> None:
    parser = argparse.ArgumentParser(description="Talk to Priya, the screening agent.")
    parser.add_argument("--version", default="v1_good", help="prompt file name in agent/prompts")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--text", action="store_true", help="text chat in the terminal")
    mode.add_argument("--wav", help="run one voice turn on this caller wav and print the result")
    args = parser.parse_args()

    if args.text:
        run_text_chat(args.version)
    else:
        run_wav_turn(args.version, args.wav)


def run_wav_turn(prompt_version: str, wav_path: str) -> None:
    """Run a single voice turn (empty history) and print the timings."""
    from rich.console import Console

    if not Path(wav_path).exists():
        raise SystemExit(f"File not found: {wav_path}")
    result = VoiceAgent(prompt_version).voice_turn(wav_path, history=[])
    Console().print_json(data=result)


if __name__ == "__main__":
    main()
