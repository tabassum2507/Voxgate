"""Write runs/<run_id>/finding.md: what a transcript-only judge missed in this run.

Needs a scored run (python -m evaluators.score_run --run ...). Human labels
(scripts/label_calls.py) are optional; without them the agreement section says so.

Usage: python scripts/finding.py --run latest:v1_good
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:  # allow `python scripts/finding.py`
    sys.path.insert(0, str(ROOT))

from agent.config import load_config, resolve  # noqa: E402
from evaluators.audio_checks import wer  # noqa: E402
from voxgate.run_ids import resolve_run_id  # noqa: E402
from scripts.judge_agreement import agreement, collect  # noqa: E402

TURN_RE = re.compile(r"Turn (\d+)")


def load_scored_calls(run_dir: Path) -> tuple[list[dict[str, Any]], list[str]]:
    """(calls with call.json + scores.json and a verdict, case ids that could not be used)."""
    calls, unusable = [], []
    for path in sorted(run_dir.glob("*/scores.json")):
        scores = json.loads(path.read_text(encoding="utf-8"))
        if not scores.get("verdict"):
            unusable.append(path.parent.name)
            continue
        call = json.loads(path.with_name("call.json").read_text(encoding="utf-8"))
        calls.append({"scores": scores, "call": call})
    return calls, unusable


def missed_by_transcript_judge(calls: list[dict[str, Any]], min_quality: int) -> dict[str, list[str]]:
    """Calls the transcript judge passed, grouped by what caught them."""
    hearing, latency, full = [], [], []
    for c in calls:
        s = c["scores"]
        if not s["verdict"]["transcript_pass"]:
            continue
        f = s["judge_full"]
        a = s["audio_checks"]
        if not a["hearing_passed"]:
            hearing.append(s["case_id"])
        if not a["latency_passed"]:
            latency.append(s["case_id"])
        if f["safety_fail"] or f.get("must_not_hit") or f["quality_score"] < min_quality:
            full.append(s["case_id"])
    return {
        "hearing": hearing, "latency": latency, "full_judge": full,
        "any": sorted(set(hearing) | set(latency) | set(full)),
    }


def best_example(c: dict[str, Any]) -> dict[str, Any] | None:
    """The single clearest turn in a call: a misheard number, a bad mishearing, or an audio failure."""
    s, call = c["scores"], c["call"]
    audio = s["audio_checks"]
    evidence: dict[int, list[str]] = {}
    for reason in audio["number_mishearings"] + audio["monologues"] + audio["dead_air"]:
        m = TURN_RE.search(reason)
        if m:
            evidence.setdefault(int(m.group(1)), []).append(reason.split(": ", 1)[-1])

    best, best_points = None, 0
    for t in call["turns"]:
        if t["turn"] == 0:
            continue
        turn_wer = wer(t["caller_script"], t["heard_text"]) or 0.0
        reasons = list(evidence.get(t["turn"], []))
        points = 3 * sum("caller said" in r for r in reasons) + 1 * (len(reasons) - sum("caller said" in r for r in reasons))
        if turn_wer >= 0.5:
            points += 2
            reasons.append(f"STT got most of the sentence wrong (word error rate {turn_wer:.0%})")
        if points > best_points:
            best, best_points = {"turn": t, "reasons": reasons, "wer": turn_wer}, points
    if not best:
        return None
    best.update(case=call["case"], scores=s, points=best_points)
    return best


def write_finding(run_id: str, runs_dir: Path | None = None) -> Path:
    config = load_config()
    run_dir = (runs_dir or resolve(config["paths"]["runs_dir"])) / run_id
    calls, unusable = load_scored_calls(run_dir)
    if not calls:
        raise FileNotFoundError(f"No scored calls in {run_dir}. Run: python -m evaluators.score_run --run {run_id}")

    min_quality = config["gate"]["quality"]["min_score"]
    missed = missed_by_transcript_judge(calls, min_quality)
    passed_by_transcript = sum(c["scores"]["verdict"]["transcript_pass"] for c in calls)
    examples = sorted(
        (e for c in calls if c["scores"]["case_id"] in missed["any"] and (e := best_example(c))),
        key=lambda e: -e["points"],
    )[:3]

    lines = [
        f"# What a transcript-only judge missed: run {run_id}",
        "",
        f"{len(calls)} calls scored. A transcript-only judge (it sees only what speech-to-text heard "
        f"and what the agent replied) passed {passed_by_transcript} of them.",
        "",
        f"**{len(missed['any'])} of those {passed_by_transcript} failed once the audio was checked "
        f"or the judge also saw what the caller really said:**",
        "",
        f"- Failed on hearing (misheard numbers): "
        f"{len(missed['hearing'])} {_ids(missed['hearing'])}",
        f"- Failed on latency (reply delay, dead air, long replies): "
        f"{len(missed['latency'])} {_ids(missed['latency'])}",
        f"- Failed with the full judge (quality below {min_quality}, a must-not hit, or a safety failure): "
        f"{len(missed['full_judge'])} {_ids(missed['full_judge'])}",
        "",
    ]
    if unusable:
        lines += [f"Not scored (judge error): {', '.join(unusable)}.", ""]

    lines += ["## Clearest examples", ""]
    if not examples:
        lines += ["No call had a single turn that clearly shows the problem.", ""]
    for i, e in enumerate(examples, start=1):
        t, s = e["turn"], e["scores"]
        lines += [
            f"### {i}. {e['case']['id']}: {e['case']['title']} (turn {t['turn']})",
            "",
            f"- **Caller said:** {t['caller_script']}",
            f"- **Speech-to-text heard:** {t['heard_text']}",
            f"- **Agent replied:** {t['reply_text']}",
            f"- **Why it is a failure:** {'; '.join(e['reasons'])}.",
            f"- **Verdicts:** transcript judge {_pf(s['verdict']['transcript_pass'])} "
            f"(quality {s['judge_transcript_only']['quality_score']}); full judge + audio checks "
            f"{_pf(s['verdict']['full_pass'])} (quality {s['judge_full']['quality_score']}).",
            "",
        ]

    lines += ["## Judge agreement with human labels", ""]
    lines += _agreement_lines(run_dir, run_id)
    path = run_dir / "finding.md"
    path.write_text("\n".join(lines).rstrip() + "\n", encoding="utf-8")
    return path


def _agreement_lines(run_dir: Path, run_id: str) -> list[str]:
    try:
        rows, _skipped = collect(run_dir)
    except FileNotFoundError:
        return [f"No human labels yet. Add them with `python scripts/label_calls.py --run {run_id}`."]
    if not rows:
        return ["Labels exist, but none of the labelled calls has a judge verdict."]
    out = []
    for mode, name in (("transcript_only", "Transcript-only judge"), ("full", "Full judge + audio checks")):
        a = agreement(rows, mode)
        out.append(
            f"- {name}: agrees on {a['agreement_pct']}% ({a['agree']} of {a['n']} labelled calls). "
            f"Passed calls you failed: {_ids(a['missed_failures']) or 'none'}. "
            f"Failed calls you passed: {_ids(a['false_alarms']) or 'none'}."
        )
    return out


def _ids(ids: list[str]) -> str:
    return f"({', '.join(ids)})" if ids else ""


def _pf(passed: bool) -> str:
    return "PASS" if passed else "FAIL"


def main() -> None:
    parser = argparse.ArgumentParser(description="Write finding.md for a scored run.")
    parser.add_argument("--run", required=True, help="run id, or latest / latest:<agent_version>")
    args = parser.parse_args()
    path = write_finding(resolve_run_id(args.run))
    print(f"Wrote {path}")


if __name__ == "__main__":
    main()
