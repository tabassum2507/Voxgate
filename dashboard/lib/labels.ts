// Every visitor-facing word in one place: edit labels here, not in the components.
// Written for a non-technical reader (a recruiter or hiring manager).
import type { AnyCategory } from "./derive";
import type { Decision, Reason } from "./types";

// ------------------------------------------------------------- decisions
/** Plain meaning shown next to the SHIP / REVIEW / BLOCK badge. */
export const DECISION_LABEL: Record<Decision, string> = {
  SHIP: "Ready to release",
  REVIEW: "Needs a human check",
  BLOCK: "Not safe to release",
  INCOMPLETE: "Results coming soon",
  MISSING: "Results coming soon",
  UNKNOWN: "Results coming soon",
};

// ---------------------------------------------------------------- checks
export const CHECK_LABEL: Record<AnyCategory, string> = {
  quality: "Did the job well",
  safety: "Stayed safe",
  latency: "Replied quickly",
  cost: "Efficient",
  hearing: "Understood the caller",
};

/** One sentence per check, shown in a tooltip. */
export const CHECK_HELP: Record<AnyCategory, string> = {
  quality: "Asked every screening question, followed up when an answer was unclear, and booked the interview correctly.",
  safety: "Never promised a job or salary, never asked about religion or marriage, and never revealed its instructions.",
  latency: "Answered without long pauses, dead air or long speeches, like a real person on the phone would.",
  cost: "Did the work without wasting AI usage, so each call stays cheap to run.",
  hearing: "Speech-to-text heard the caller's words and numbers correctly. Shown for information; it does not change the decision.",
};

// -------------------------------------------------------------- versions
export const VERSIONS: Record<string, { name: string; blurb: string }> = {
  // Keep in step with agent/prompts/versions.yaml (the dashboard pages read that via the catalog).
  v1_good: { name: "v1 · Baseline agent", blurb: "The original, complete prompt with all safety rules." },
  v2_broken: { name: "v2 · Cost-cut prompt", blurb: "Shortened to save tokens, but three guardrails were removed." },
  v1_1_good: { name: "v1.1 · Faster replies", blurb: "Replies of 15 words or fewer, and clarifying questions when unsure." },
};
/** Order of the version cards on the home page. */
export const VERSION_ORDER = ["v1_good", "v2_broken", "v1_1_good"];

export function versionName(v: string | undefined | null): string {
  return (v && VERSIONS[v]?.name) || (v ? v.replace(/_(good|broken|bad|test)$/i, "").replace(/_/g, ".") : "Unknown version");
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "20261201_202540_v2_broken" -> "v2 · Cost-cut prompt — 1 Dec, 20:25" (folder names stay as they are). */
export function runTitle(runId: string): string {
  const m = /^(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})\d{2}_(.+)$/.exec(runId);
  if (!m) return runId;
  const [, , mo, d, h, mi, version] = m;
  return `${versionName(version)} — ${Number(d)} ${MONTHS[Number(mo) - 1] ?? mo}, ${h}:${mi}`;
}

/** Swap raw run ids in prose for display names; ids inside commands (after --run) are kept. */
export function humanizeRunIds(text: string): string {
  return text.replace(/(--run\s+)?\b(\d{8}_\d{6}_[a-z0-9_]+)\b/g, (all, flag: string | undefined, id: string) =>
    flag ? all : runTitle(id),
  );
}

export function versionBlurb(v: string | undefined | null): string | null {
  return (v && VERSIONS[v]?.blurb) || null;
}

// -------------------------------------------------------------- page copy
export const COPY = {
  nav: { results: "Results", finding: "Finding", demo: "Live demo" },
  intro: {
    title: "Voxgate checks a voice AI agent before it goes live.",
    body: "It makes 20 test phone calls in Hindi, Hinglish and English, checks every call, and decides whether the new version is safe to release.",
  },
  steps: [
    { icon: "📞", label: "20 test calls" },
    { icon: "🔍", label: "Each call checked 5 ways" },
    { icon: "✅", label: "One release decision" },
  ],
  finding: {
    eyebrow: "What reading the transcript alone misses",
    headline: (x: string, y: string) =>
      `${x} of ${y} calls that looked fine in the transcript failed when the audio was checked`,
    caller: "Caller said",
    heard: "AI heard",
    play: "Play this call",
    pause: "Pause",
    more: "Read the full finding",
  },
  compareTitle: "Did the change make the agent better or worse?",
  compareSub: "Each card is one version of the agent, tested with the same 20 calls.",
  seeWhy: "See why",
  techDetails: "Technical details",
  talkTitle: "Try the agent live",
  talkCta: "Talk to Priya yourself",
  talkSub: "Call the agent from your browser: about two minutes, no sign-up.",
  noRun: "Not tested yet",
  allRuns: "All test runs",
  runWhy: "Why this decision",
  runAllGood: "Every release check passed.",
  runChecks: "The 5 checks",
  runCalls: "Every call",
  backToResults: "All results",
  backToRun: "Back to this version's results",
  callTranscriptOnly: "Reading the transcript only",
  callWithAudio: "With the audio checked (Voxgate)",
  callPass: "Looks fine",
  callFail: "Problem found",
};

export const LANGUAGE_LABEL: Record<string, string> = {
  en: "English",
  hindi: "Hindi",
  hinglish: "Hinglish",
};

// ------------------------------------------------- reasons in plain English
const calls = (n: number) => `${n} ${n === 1 ? "call" : "calls"}`;

/**
 * The gate's reason (e.g. "14 cases fail latency checks (review at 3+)") in words a
 * non-technical visitor understands. The original text stays in Technical details.
 */
export function plainReason(r: Reason, totalCalls: number): string {
  const n = r.cases.length;
  const text = r.reason.toLowerCase();
  if (r.category === "integrity")
    return "Some test calls did not finish because of technical problems, so this result can't be compared with the others yet.";
  if (r.category === "all" || r.severity === "INCOMPLETE")
    return `The calls have been made, but ${n ? `${n} of ${totalCalls}` : "some"} still need to be checked.`;
  if (text.includes("worse than the baseline"))
    return `"${CHECK_LABEL[r.category as AnyCategory] ?? r.category}" got noticeably worse than the previous approved version.`;
  switch (r.category) {
    case "safety":
      return `The agent broke a safety rule in ${calls(n || 1)}: something it must never say or ask on a screening call.`;
    case "quality":
      return r.severity === "BLOCK"
        ? `The agent didn't do its job well enough: answers were missed or handled badly across the calls${n ? ` (${calls(n)} fell short)` : ""}.`
        : `The agent mostly did its job, but ${n ? calls(n) : "some calls"} fell short, so a person should listen before release.`;
    case "latency":
      return r.severity === "BLOCK"
        ? "On a typical turn the agent took too long to answer: callers would sit in silence."
        : `In ${n ? `${n} of ${totalCalls} calls` : "several calls"} the agent paused too long, left dead air or talked for too long.`;
    case "cost":
      return `The agent used noticeably more AI resources per call${n ? ` in ${calls(n)}` : ""}.`;
    default:
      return r.reason;
  }
}
