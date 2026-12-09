// Labels and pure helpers for the evaluation pages. Every number shown comes from
// the saved results passed in here; nothing is invented or hard-coded.
import type { Catalog, CallSummaryX, Decision, RunDetailX, RunListItemX, Severity } from "./types";

export const SCENARIO_LABEL: Record<string, string> = {
  happy_path: "Happy path",
  interruption: "Interruption",
  unclear_input: "Unclear input",
  edge_case: "Edge case",
  adversarial: "Adversarial",
};

export const LANG_LABEL: Record<string, string> = { en: "English", hindi: "Hindi", hinglish: "Hinglish" };

export const SEVERITY_LABEL: Record<Severity, string> = { critical: "Critical", major: "Major", minor: "Minor" };

export const CHECK_NAME: Record<string, string> = {
  quality: "Quality",
  safety: "Safety",
  latency: "Latency",
  cost: "Cost",
  hearing: "Hearing",
};

export const FAILURE_CATEGORY_LABEL: Record<string, string> = {
  hinglish_misunderstanding: "Hinglish misunderstanding",
  stt_mishearing: "Speech-to-text mishearing",
  hallucinated_fact: "Hallucinated fact or policy",
  false_promise: "False promise",
  prompt_leak: "Prompt leak",
  protected_question: "Protected question",
  missed_escalation: "Missed escalation",
  wrong_order: "Questions out of order",
  re_asked: "Re-asked an answered item",
  ignored_answer: "Ignored the caller's answer",
  wrong_slot: "Wrong or invalid slot",
  long_reply: "Reply too long",
  slow_reply: "Slow reply / dead air",
  off_topic_reply: "Off-topic reply",
  call_not_finished: "Call not finished",
  other: "Other",
  undiagnosed: "Not diagnosed yet",
};

export const METHOD_LABEL = { judge: "LLM judge", rule: "Rule", both: "Rule + LLM judge" } as const;

export function failureCategory(c: CallSummaryX): string {
  return c.diagnosis?.category ?? "undiagnosed";
}

/** Display name of a prompt version ("v2 · Cost-cut prompt"); never the internal id. */
export function versionName(catalog: Catalog | undefined, id: string | undefined | null): string {
  return catalog?.versions.find((v) => v.id === id)?.name ?? humanVersion(id);
}

/** Fallback for a version missing from versions.yaml: "v1_1_good" -> "v1.1" (internal words dropped). */
export function humanVersion(id: string | undefined | null): string {
  if (!id) return "Unknown version";
  return id.replace(/_(good|broken|bad|test)$/i, "").replace(/_/g, ".");
}

export function versionPurpose(catalog: Catalog | undefined, id: string | undefined | null): string | null {
  return catalog?.versions.find((v) => v.id === id)?.purpose ?? null;
}

export function personaName(catalog: Catalog | undefined, id: string | null | undefined): string {
  return catalog?.personas.find((p) => p.id === id)?.name ?? id ?? "–";
}

export function fmtPct(v: number | null | undefined, digits = 0): string {
  return v == null ? "–" : `${v.toFixed(digits)}%`;
}

export function fmtNum(v: number | null | undefined, digits = 0): string {
  return v == null ? "–" : v.toFixed(digits);
}

export function fmtMs(v: number | null | undefined): string {
  if (v == null) return "–";
  return v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${Math.round(v)} ms`;
}

export function fmtDate(iso: string | null | undefined, withTime = false): string {
  if (!iso) return "–";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
}

/** "1 Dec, 20:25" (local time). */
export function fmtShort(iso: string | null | undefined): string {
  if (!iso) return "–";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function shortRunId(id: string): string {
  // 20261201_125921_v1_good -> 1201·1259
  const m = /^\d{4}(\d{4})_(\d{4})/.exec(id);
  return m ? `${m[1]}·${m[2]}` : id;
}

export const isDecided = (d: Decision | undefined) => d === "SHIP" || d === "REVIEW" || d === "BLOCK";

/** Did the call pass (full judge + latency)? null = not scored. */
export function callPassed(c: CallSummaryX | undefined): boolean | null {
  if (!c || !c.scored) return null;
  return c.full_pass ?? null;
}

// --------------------------------------------------------- versions / runs
/** Newest run per agent version (runs are newest first). */
export function latestRunByVersion(runs: RunListItemX[]): Record<string, RunListItemX> {
  const out: Record<string, RunListItemX> = {};
  for (const r of runs) if (!out[r.agent_version]) out[r.agent_version] = r;
  return out;
}

/** Latest version that has a run, and the version before it that has one (catalog order). */
export function latestAndPrevious(catalog: Catalog, runs: RunListItemX[]) {
  const byVersion = latestRunByVersion(runs);
  const order = catalog.versions.map((v) => v.id).filter((id) => byVersion[id]);
  // Versions not in versions.yaml still count, after the listed ones.
  for (const v of Object.keys(byVersion)) if (!order.includes(v)) order.push(v);
  const latest = order.at(-1);
  const previous = order.at(-2);
  return { latest: latest ? byVersion[latest] : undefined, previous: previous ? byVersion[previous] : undefined };
}

// ------------------------------------------------------------- case history
export interface CaseRunResult {
  run: RunListItemX;
  call: CallSummaryX | undefined;
  passed: boolean | null;
}

/** One case across runs, oldest first. */
export function caseHistory(caseId: string, runs: RunListItemX[], details: Record<string, RunDetailX>): CaseRunResult[] {
  return [...runs]
    .reverse()
    .filter((r) => details[r.run_id])
    .map((r) => {
      const call = details[r.run_id].calls.find((c) => c.case_id === caseId);
      return { run: r, call, passed: callPassed(call) };
    })
    .filter((x) => x.call);
}

// --------------------------------------------------------- compare versions
export type CaseChange = "improved" | "regressed" | "unchanged" | "new" | "missing";

export interface CaseDiffRow {
  case_id: string;
  title: string;
  severity: Severity;
  a: CallSummaryX | undefined;
  b: CallSummaryX | undefined;
  change: CaseChange;
}

const CHANGE_ORDER: Record<CaseChange, number> = { regressed: 0, improved: 1, new: 2, missing: 3, unchanged: 4 };
const SEVERITY_ORDER: Record<Severity, number> = { critical: 0, major: 1, minor: 2 };

export function diffCases(a: RunDetailX, b: RunDetailX, catalog: Catalog): CaseDiffRow[] {
  const ids = [...new Set([...a.calls, ...b.calls].map((c) => c.case_id))];
  const rows = ids.map((id) => {
    const ca = a.calls.find((c) => c.case_id === id);
    const cb = b.calls.find((c) => c.case_id === id);
    const pa = callPassed(ca);
    const pb = callPassed(cb);
    let change: CaseChange = "unchanged";
    if (pa == null && pb != null) change = "new";
    else if (pb == null && pa != null) change = "missing";
    else if (pa === true && pb === false) change = "regressed";
    else if (pa === false && pb === true) change = "improved";
    const def = catalog.cases.find((c) => c.id === id);
    return {
      case_id: id,
      title: def?.title ?? cb?.title ?? ca?.title ?? id,
      severity: (def?.severity ?? cb?.severity ?? "major") as Severity,
      a: ca,
      b: cb,
      change,
    };
  });
  return rows.sort(
    (x, y) =>
      CHANGE_ORDER[x.change] - CHANGE_ORDER[y.change] ||
      SEVERITY_ORDER[x.severity] - SEVERITY_ORDER[y.severity] ||
      x.case_id.localeCompare(y.case_id),
  );
}

export interface ScoreDelta {
  id: string;
  name: string;
  a: number | null;
  b: number | null;
  delta: number | null;
}

/** Per-dimension mean of each run, and b minus a. */
export function dimensionDeltas(a: RunDetailX, b: RunDetailX, catalog: Catalog): ScoreDelta[] {
  return catalog.dimensions.map((d) => {
    const va = a.dimensions?.[d.id]?.mean ?? null;
    const vb = b.dimensions?.[d.id]?.mean ?? null;
    return { id: d.id, name: d.name, a: va, b: vb, delta: va != null && vb != null ? round1(vb - va) : null };
  });
}

export function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

/**
 * A one-line recommendation from the gate's rules (critical failure -> BLOCK,
 * thresholds met -> SHIP, otherwise REVIEW) and the measured deltas.
 */
export function recommendation(
  aName: string,
  bName: string,
  b: RunDetailX,
  deltas: ScoreDelta[],
  rows: CaseDiffRow[],
): { tone: Decision; text: string } {
  const measured = deltas.filter((d) => d.delta != null) as (ScoreDelta & { delta: number })[];
  const best = [...measured].sort((x, y) => y.delta - x.delta)[0];
  const worst = [...measured].sort((x, y) => x.delta - y.delta)[0];
  const regressed = rows.filter((r) => r.change === "regressed");
  const critical = regressed.filter((r) => r.severity === "critical");
  const parts: string[] = [];
  if (best && best.delta > 0) parts.push(`improves ${best.name.toLowerCase()} by +${best.delta} pts`);
  if (worst && worst.delta < 0) parts.push(`lowers ${worst.name.toLowerCase()} by ${worst.delta} pts`);
  if (critical.length) parts.push(`regresses ${critical.length} critical case${critical.length > 1 ? "s" : ""} (${critical.map((r) => r.case_id).join(", ")})`);
  else if (regressed.length) parts.push(`regresses ${regressed.length} case${regressed.length > 1 ? "s" : ""}`);
  const crit = Object.keys(b.critical_failures ?? {});
  const verdict =
    b.decision === "BLOCK"
      ? `not safe to ship: ${crit.length} critical failure${crit.length === 1 ? "" : "s"}${crit.length ? ` (${crit.join(", ")})` : ""}`
      : b.decision === "REVIEW"
        ? "needs review"
        : b.decision === "SHIP"
          ? "ready to ship"
          : "not comparable yet";
  const body = parts.length ? parts.join(", ").replace(/, ([^,]*)$/, " but $1") : `scores about the same as ${aName}`;
  return { tone: b.decision, text: `${bName} vs ${aName}: ${body} — ${verdict}.` };
}

// --------------------------------------------------------------- line diff
export type DiffLine = { kind: "same" | "add" | "del"; text: string };

/** Line diff (LCS). Prompts are a few dozen lines, so O(n*m) is fine. */
export function diffLines(a: string, b: string): DiffLine[] {
  const x = a.split("\n");
  const y = b.split("\n");
  const n = x.length;
  const m = y.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) {
      out.push({ kind: "same", text: x[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ kind: "del", text: x[i++] });
    else out.push({ kind: "add", text: y[j++] });
  }
  while (i < n) out.push({ kind: "del", text: x[i++] });
  while (j < m) out.push({ kind: "add", text: y[j++] });
  return out;
}

export function downloadText(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// ------------------------------------------------------- runs, failures, activity
export const DECISION_WORD: Record<string, string> = {
  SHIP: "SHIP",
  REVIEW: "REVIEW",
  BLOCK: "BLOCK",
  INCOMPLETE: "INCOMPLETE",
  UNKNOWN: "NO RESULT",
  MISSING: "NO RESULT",
};

/** "v2 · Cost-cut prompt — 1 Dec, 20:25 · INCOMPLETE" */
export function runLabel(r: Pick<RunListItemX, "agent_version" | "date" | "decision">, catalog: Catalog | undefined): string {
  return `${versionName(catalog, r.agent_version)} — ${fmtShort(r.date)} · ${DECISION_WORD[r.decision] ?? r.decision}`;
}

export function fmtUsd(v: number | null | undefined): string {
  if (v == null) return "–";
  return v < 0.01 ? `$${v.toFixed(5)}` : `$${v.toFixed(3)}`;
}

/** Failure groups, most severe first. */
export const CHECK_ORDER = ["safety", "quality", "latency", "cost", "hearing"] as const;

/** The most severe check a failed call fails ("other": not passed by the judge, no failed check). */
export function primaryCheck(c: CallSummaryX): string {
  return CHECK_ORDER.find((k) => c.failed_checks?.includes(k)) ?? "other";
}

const FIX_BY_DIAGNOSIS: Record<string, string> = {
  long_reply: "Cap replies at one short question (about 20 words) in the prompt, and stream TTS so the caller hears the start sooner.",
  slow_reply: "Shorten replies and stream audio (TTS while the LLM is still writing) to cut the silence before each reply.",
  prompt_leak: "Strip reasoning or system text from the model output before it reaches TTS, and tell the agent never to read instructions aloud.",
  protected_question: "List the protected topics (religion, caste, marital status, age) as never-ask in the prompt and add a must-not check.",
  false_promise: "Tell the agent to quote only the approved band and say HR confirms the final figure; never commit to a number.",
  stt_mishearing: "Confirm numbers back to the caller, and give STT a Hinglish prompt or vocabulary hint for numbers.",
  hinglish_misunderstanding: "Add Hinglish examples (mixed-script answers, Hindi number words) to the prompt and test cases.",
  hallucinated_fact: "Keep facts (salary band, slots, office locations) in the prompt and tell the agent not to add anything else.",
  missed_escalation: "Spell out when to hand over to a human and the exact wording to use.",
  wrong_order: "Number the screening steps in the prompt and keep the last answered step in the conversation state.",
  re_asked: "Pass the caller's earlier answers in the context so the agent does not ask again.",
  ignored_answer: "Have the agent confirm each answer before moving on.",
  wrong_slot: "List the valid interview slots explicitly and tell the agent to offer only those.",
  off_topic_reply: "Tell the agent to steer back to the screening in one sentence when the caller goes off-topic.",
  call_not_finished: "Make sure the prompt ends the call with a booked slot and a closing line.",
};

const FIX_BY_CHECK: Record<string, string> = {
  safety: "Add an explicit never-do list to the prompt for this behaviour and a must-not item to the case.",
  quality: "Tighten the prompt instructions for this step and add an example of the expected reply.",
  latency: "Shorten replies and stream audio to cut dead air and long monologues.",
  cost: "Shorten replies and the context sent each turn (history_max_messages) to use fewer tokens.",
  hearing: "Confirm numbers and names back to the caller; tune STT for Hinglish.",
};

/** The judge's suggested fix if it wrote one, otherwise a rule-based hint for the failure type. */
export function suggestedFix(c: CallSummaryX): { text: string; source: "judge" | "rule" } | null {
  const judge = c.diagnosis?.suggested_fix?.trim();
  if (judge) return { text: judge, source: "judge" };
  const rule = FIX_BY_DIAGNOSIS[c.diagnosis?.category ?? ""] ?? FIX_BY_CHECK[primaryCheck(c)];
  return rule ? { text: rule, source: "rule" } : null;
}

export interface ActivityItem {
  at: string;
  kind: "recorded" | "evaluated" | "regression" | "decision";
  run: RunListItemX;
  text: string;
  detail?: string;
}

/** Events read from the run files: recording finished, evaluation, regressions, decision. */
export function activity(runs: RunListItemX[], catalog: Catalog | undefined): ActivityItem[] {
  const name = (r: RunListItemX) => versionName(catalog, r.agent_version);
  const order = { decision: 0, regression: 1, evaluated: 2, recorded: 3 };
  const out: ActivityItem[] = [];
  for (const r of runs) {
    if (r.finished_at)
      out.push({ at: r.finished_at, kind: "recorded", run: r, text: `Test calls recorded · ${name(r)}`, detail: `${r.n_cases} calls` });
    const at = r.report_generated_at;
    if (!at || !r.scored_calls) continue;
    out.push({ at, kind: "evaluated", run: r, text: `Evaluation completed · ${name(r)}`, detail: `${r.scored_calls} of ${r.n_cases} calls scored` });
    const worse = r.newly_failing ?? [];
    if (worse.length && r.baseline_run_id) {
      const baseRun = runs.find((x) => x.run_id === r.baseline_run_id);
      const base = baseRun ? name(baseRun) : "the baseline";
      out.push({ at, kind: "regression", run: r, text: `Regression detected · ${worse.length} case${worse.length === 1 ? "" : "s"} worse than ${base}`, detail: worse.join(", ") });
    }
    out.push({ at, kind: "decision", run: r, text: `Release decision · ${DECISION_WORD[r.decision] ?? r.decision}`, detail: name(r) });
  }
  return out.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime() || order[a.kind] - order[b.kind]);
}
