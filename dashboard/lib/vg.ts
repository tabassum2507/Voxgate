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

export function versionName(catalog: Catalog | undefined, id: string | undefined): string {
  return catalog?.versions.find((v) => v.id === id)?.name ?? id ?? "";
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
