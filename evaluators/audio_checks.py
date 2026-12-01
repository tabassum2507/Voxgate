"""Voice-specific checks on a recorded run: things a transcript-only judge misses.

Two separate results per call (caller turns only; Priya's opening greeting has no
caller turn to answer, so it is reported but not scored):

LATENCY (thresholds: gate.latency)
  response delay   median and p90 of response_delay_ms (STT + LLM + TTS)
  dead air         agent-side silence >= dead_air_seconds: the delay plus any
                   leading silence in the reply audio, and long pauses inside a reply
  monologues       replies longer than monologue_seconds_max of audio (word count shown;
                   replies over 20 words are the judge's instruction_following concern)

HEARING (thresholds: gate.hearing) - reported next to the 4 categories, never decides latency
  WER              what the caller said vs heard_text, both normalized (reported, not gated)
  number mishearing  a number the caller said that STT did not hear

Writes runs/<run_id>/<case_id>/audio_checks.json and returns the results.

Usage: python -m evaluators.audio_checks --run <run_id | latest:v1_good>
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

import numpy as np

from agent.config import load_config, resolve
from evaluators.hindi_text import canonical_tokens, find_numbers, format_number, mostly_roman, normalize_tokens

SILENCE_DBFS = -50  # quieter than this counts as silence in Piper audio


# ------------------------------------------------------------------ run
def check_run(run_id: str) -> list[dict[str, Any]]:
    run_dir = resolve(load_config()["paths"]["runs_dir"]) / run_id
    calls = sorted(run_dir.glob("*/call.json"))
    if not calls:
        raise FileNotFoundError(f"No calls found in {run_dir}")
    return [check_call(path) for path in calls]


def check_call(call_json: Path, gate: dict[str, Any] | None = None) -> dict[str, Any]:
    """Run the latency and hearing checks on one call.json; save audio_checks.json next to it."""
    gate = gate or load_config()["gate"]
    lat, hear = gate["latency"], gate["hearing"]
    call = json.loads(call_json.read_text(encoding="utf-8"))
    turns = [turn for turn in call["turns"] if turn["turn"] > 0]
    opening = next((turn for turn in call["turns"] if turn["turn"] == 0), None)

    # latency
    delays = [turn["response_delay_ms"] for turn in turns]
    dead_air = [r for turn in turns for r in dead_air_events(turn, lat["dead_air_seconds"])]
    monologues = [
        f"Turn {turn['turn']}: reply is {turn['reply_audio_ms'] / 1000:.1f}s "
        f"({_words(turn)} words), max {lat['monologue_seconds_max']}s"
        for turn in turns
        if turn["reply_audio_ms"] > lat["monologue_seconds_max"] * 1000
    ]
    median = float(np.median(delays)) if delays else None
    p90 = float(np.percentile(delays, 90)) if delays else None
    latency_reasons = _latency_reasons(lat, median, p90, dead_air, monologues)

    # hearing
    wers = [w for turn in turns if (w := turn_wer(turn)) is not None]
    mishearings = [m for turn in turns for m in number_mishearings(turn)]
    avg_wer = sum(wers) / len(wers) if wers else None
    hearing_reasons = mishearings if hear.get("fail_on_number_mishearing", True) else []

    result = {
        "case_id": call["case"]["id"],
        "language": call["case"]["language"],
        "turns": len(turns),
        # latency
        "median_delay_ms": round(median) if median is not None else None,
        "p90_delay_ms": round(p90) if p90 is not None else None,
        "dead_air": dead_air,
        "monologues": monologues,
        "longest_reply_words": max((_words(t) for t in turns), default=0),
        "latency_score": latency_score(lat, median, p90, len(dead_air), len(monologues)),
        "latency_passed": not latency_reasons,
        "latency_reasons": latency_reasons,
        # hearing
        "avg_wer": round(avg_wer, 3) if avg_wer is not None else None,
        "turn_wer": [round(w, 3) for w in wers],
        "number_mishearings": mishearings,
        "hearing_score": hearing_score(avg_wer, len(mishearings)),
        "hearing_passed": not hearing_reasons,
        "hearing_reasons": hearing_reasons,
        "opening_audio_ms": opening["reply_audio_ms"] if opening else None,
    }
    out = call_json.with_name("audio_checks.json")
    out.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    return result


def _words(turn: dict[str, Any]) -> int:
    return len(turn["reply_text"].split())


# --------------------------------------------------------------- checks
def dead_air_events(turn: dict[str, Any], dead_air_seconds: float) -> list[str]:
    """Silence the caller hears from the agent's side in this turn."""
    from pydub import AudioSegment
    from pydub.silence import detect_leading_silence, detect_silence

    limit_ms = dead_air_seconds * 1000
    reply = AudioSegment.from_wav(turn["reply_wav"])
    leading = detect_leading_silence(reply, silence_threshold=SILENCE_DBFS)
    events = []
    gap = turn["response_delay_ms"] + leading
    if gap >= limit_ms:
        events.append(f"Turn {turn['turn']}: {gap / 1000:.1f}s of silence before the reply")
    for start, end in detect_silence(reply, min_silence_len=int(limit_ms), silence_thresh=SILENCE_DBFS):
        if start > leading:  # a pause inside the reply, not the leading silence again
            events.append(f"Turn {turn['turn']}: {(end - start) / 1000:.1f}s pause inside the reply")
    return events


def turn_wer(turn: dict[str, Any]) -> float | None:
    """WER for one turn. If STT wrote mostly Roman script (English), compare with the Roman script."""
    reference = turn.get("caller_script")
    roman = turn.get("caller_script_roman")
    if roman and mostly_roman(turn["heard_text"]) and not mostly_roman(reference or ""):
        reference = roman
    return wer(reference, turn["heard_text"])


def wer(caller_script: str | None, heard_text: str) -> float | None:
    """Word error rate after normalization: numbers by value ('तीस' == '30') and English
    words via evaluators/lexicon.yaml ('experience' == 'एक्सपीरियंस')."""
    import jiwer

    ref = canonical_tokens(caller_script or "")
    if not ref:
        return None
    hyp = canonical_tokens(heard_text)
    return jiwer.wer(" ".join(ref), " ".join(hyp)) if hyp else 1.0


def number_mishearings(turn: dict[str, Any]) -> list[str]:
    """Numbers in the caller's script that STT did not hear (compared by value)."""
    import jiwer

    ref = normalize_tokens(turn["caller_script"] or "")
    hyp = normalize_tokens(turn["heard_text"])
    heard_values = {p.value for p in find_numbers(hyp)}
    missing = [p for p in find_numbers(ref) if p.value not in heard_values]
    if not missing:
        return []

    alignment = jiwer.process_words(" ".join(ref), " ".join(hyp)).alignments[0] if hyp else []
    raw_words = (turn["caller_script"] or "").split()
    return [
        f"Turn {turn['turn']}: caller said '{_original_words(raw_words, p.text)}' "
        f"({format_number(p.value)}), STT heard '{_heard_in_place(alignment, hyp, p.start, p.end)}'"
        for p in missing
    ]


def _heard_in_place(alignment: list[Any], hyp: list[str], start: int, end: int) -> str:
    """The hypothesis words aligned to ref tokens [start, end)."""
    words: list[str] = []
    for chunk in alignment:
        if chunk.ref_end_idx > start and chunk.ref_start_idx < end and chunk.type != "delete":
            words += hyp[chunk.hyp_start_idx:chunk.hyp_end_idx]
    return " ".join(words) or "(nothing)"


def _original_words(raw_words: list[str], normalized: str) -> str:
    """Show the caller's own spelling (with nukta etc.) when it can be found."""
    n = len(normalized.split())
    for i in range(len(raw_words) - n + 1):
        chunk = raw_words[i:i + n]
        if " ".join(normalize_tokens(" ".join(chunk))) == normalized:
            return " ".join(w.strip("।,.?!") for w in chunk)
    return normalized


# ---------------------------------------------------------------- scoring
def latency_score(
    t: dict[str, Any], median: float | None, p90: float | None, dead_air: int, monologues: int
) -> int:
    """0-100: -25 if median over, -25 if p90 over, -10 per dead-air event and per monologue."""
    if median is None:
        return 0
    limits = t["response_delay"]
    score = 100
    score -= 25 * (median > limits["median_ms_max"]) + 25 * (p90 > limits["p90_ms_max"])
    score -= 10 * (dead_air + monologues)
    return max(0, score)


def hearing_score(avg_wer: float | None, mishearings: int) -> int:
    """0-100: 100 x (1 - average WER), minus 15 per misheard number."""
    if avg_wer is None:
        return 0
    return max(0, round(100 * (1 - min(1.0, avg_wer))) - 15 * mishearings)


def _latency_reasons(
    t: dict[str, Any], median: float | None, p90: float | None, dead_air: list[str], monologues: list[str]
) -> list[str]:
    limits = t["response_delay"]
    if median is None:
        return ["No caller turns completed"]
    reasons = []
    if median > limits["median_ms_max"]:
        reasons.append(f"Median response delay {median:.0f} ms > {limits['median_ms_max']} ms")
    if p90 > limits["p90_ms_max"]:
        reasons.append(f"p90 response delay {p90:.0f} ms > {limits['p90_ms_max']} ms")
    if len(dead_air) > t["dead_air_max_per_call"]:
        reasons.append(f"{len(dead_air)} dead-air events (max {t['dead_air_max_per_call']})")
        reasons += dead_air
    return reasons + monologues


# -------------------------------------------------------------------- CLI
def print_results(run_id: str, results: list[dict[str, Any]]) -> None:
    from rich.console import Console
    from rich.table import Table

    table = Table(title=f"Audio checks: {run_id}")
    for col in ("Case", "Median delay", "p90 delay", "Dead air", "Monologues", "Longest reply",
                "Latency", "Avg WER", "Numbers misheard", "Hearing"):
        table.add_column(col, justify="left" if col == "Case" else "right")
    for r in results:
        table.add_row(
            r["case_id"], _ms(r["median_delay_ms"]), _ms(r["p90_delay_ms"]),
            str(len(r["dead_air"])), str(len(r["monologues"])), f"{r['longest_reply_words']} words",
            f"{r['latency_score']} {_pf(r['latency_passed'])}",
            f"{r['avg_wer']:.2f}" if r["avg_wer"] is not None else "-",
            str(len(r["number_mishearings"])), f"{r['hearing_score']} {_pf(r['hearing_passed'])}",
        )
    console = Console()
    console.print(table)
    for r in results:
        reasons = r["latency_reasons"] + r["hearing_reasons"]
        if reasons:
            console.print(f"\n[bold]{r['case_id']}[/bold]")
            for reason in reasons:
                console.print(f"  - {reason}")
    openings = [r["opening_audio_ms"] for r in results if r["opening_audio_ms"]]
    if openings:
        console.print(f"\nOpening greeting (not scored): {min(openings) / 1000:.1f}-{max(openings) / 1000:.1f}s")


def _ms(value: int | None) -> str:
    return f"{value} ms" if value is not None else "-"


def _pf(passed: bool) -> str:
    return "[green]PASS[/green]" if passed else "[red]FAIL[/red]"


def main() -> None:
    from harness.runner import resolve_run_id

    parser = argparse.ArgumentParser(description="Voice-specific checks on a recorded run.")
    parser.add_argument("--run", required=True, help="run id, or latest / latest:<agent_version>")
    args = parser.parse_args()
    run_id = resolve_run_id(args.run)
    print_results(run_id, check_run(run_id))


if __name__ == "__main__":
    main()
