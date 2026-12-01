// Read-only views over the API data. No scoring happens here: everything is
// derived from the gate result (reasons, failing_cases) and saved scores.
import type { Verdict } from "./status";
import { CATEGORIES, type CallSummary, type RunDetail, type RunListItem } from "./types";

export const ALL_CATEGORIES = [...CATEGORIES, "hearing"] as const;
export type AnyCategory = (typeof ALL_CATEGORIES)[number];

export const CATEGORY_LABEL: Record<AnyCategory, string> = {
  quality: "Quality",
  safety: "Safety",
  latency: "Latency",
  cost: "Cost",
  hearing: "Hearing",
};

/** Run-level verdict per category, from the gate's reasons (hearing is reported only). */
export function categoryVerdict(run: RunDetail, cat: AnyCategory): Verdict {
  const score = run.category_scores?.[cat];
  if (score === null || score === undefined || run.metrics.scored_calls === 0) return "none";
  if (cat === "hearing") return (run.failing_cases.hearing?.length ?? 0) > 0 ? "warn" : "pass";
  const fired = run.reasons.filter((r) => r.category === cat);
  if (fired.some((r) => r.severity === "BLOCK")) return "fail";
  if (fired.some((r) => r.severity === "REVIEW")) return "warn";
  return "pass";
}

/** Per-call verdict per category (failing_cases come from the gate). */
export function callVerdict(run: RunDetail, call: CallSummary, cat: AnyCategory): Verdict {
  if (!call.scored) return "none";
  const failing = run.failing_cases[cat]?.includes(call.case_id);
  if (cat === "hearing") return failing ? "warn" : "pass";
  return failing ? "fail" : "pass";
}

export function missedByTranscriptJudge(call: CallSummary): boolean {
  return call.transcript_pass === true && call.full_pass === false;
}

export function callFailed(run: RunDetail, call: CallSummary): boolean {
  return call.scored && CATEGORIES.some((c) => callVerdict(run, call, c) === "fail");
}

/** % change vs baseline, or null when either side is missing. */
export function deltaPct(score: number | null | undefined, base: number | null | undefined): number | null {
  if (score === null || score === undefined || base === null || base === undefined || base === 0) return null;
  return ((score - base) / base) * 100;
}

export function unscoredCount(run: Pick<RunListItem, "n_cases" | "scored_calls">): number {
  return Math.max(0, run.n_cases - run.scored_calls);
}

/** Never show 0 for a missing value. */
export function fmtScore(v: number | null | undefined): string {
  return v === null || v === undefined ? "-" : `${Math.round(v * 10) / 10}`;
}

export function fmtMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "-";
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}

// ------------------------------------------------------ number mishearings
export interface NumberMishearing {
  turn: number;
  said: string;
  value: string;
  heard: string;
}

/** Parses "Turn 2: caller said 'तीस' (30), STT heard '20 तिन'" from audio_checks. */
export function parseNumberMishearings(lines: string[] | undefined): NumberMishearing[] {
  const out: NumberMishearing[] = [];
  for (const line of lines ?? []) {
    const m = line.match(/^Turn (\d+): caller said '(.+?)' \(([\d.]+)\), STT heard '(.*)'$/);
    if (m) out.push({ turn: Number(m[1]), said: m[2], value: m[3], heard: m[4] });
  }
  return out;
}

// ------------------------------------------------------------- finding.md
export interface FindingStats {
  scored: string;
  passedByTranscript: string;
  missed: string;
  agreementTranscript: string;
  agreementFull: string;
}

/** Pulls the key numbers out of finding.md (written by scripts/finding.py). "-" if absent. */
export function parseFindingStats(md: string): FindingStats {
  const pick = (re: RegExp) => md.match(re)?.[1] ?? "-";
  return {
    scored: pick(/(\d+) calls scored/),
    passedByTranscript: pick(/passed (\d+) of them/),
    missed: pick(/\*\*(\d+) of those \d+ failed/),
    agreementTranscript: pick(/Transcript-only judge: agrees on ([\d.]+)%/),
    agreementFull: pick(/Full judge \+ audio checks: agrees on ([\d.]+)%/),
  };
}
