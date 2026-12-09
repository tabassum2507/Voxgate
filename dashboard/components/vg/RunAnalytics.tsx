"use client";

// Analytics for ONE run (the selected run): KPIs, scorecard, latency distribution,
// execution heatmap and cost. Every figure is read from the run's saved results.
// Runner errors (test infrastructure) are kept apart from agent failures, and each
// rate says what it is out of.
import Link from "next/link";
import { ArrowUpRight, Ban, CircleAlert, CircleCheck, CircleX, Info, MinusCircle } from "lucide-react";
import { Bar, BarChart, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CHECK_NAME, FAILURE_CATEGORY_LABEL, fmtMs, fmtNum, fmtPct, fmtUsd, versionName } from "@/lib/vg";
import { useWorkspace } from "@/lib/workspace";
import { cn } from "@/lib/utils";
import type { CallSummaryX, Catalog, RunDetailX, RunListItemX } from "@/lib/types";
import { DecisionPill, Drawer, Panel, SeverityPill } from "./ui";

export const CHECKS = ["quality", "safety", "latency", "cost", "hearing"] as const;
export type CallState = "passed" | "failed" | "skipped" | "error";

export function callState(c: CallSummaryX, errors: Record<string, string>): CallState {
  if (errors[c.case_id]) return "error";
  if (!c.scored) return "skipped";
  return c.full_pass ? "passed" : "failed";
}

const STATE: Record<CallState, { label: string; cell: string; icon: React.ElementType; text: string }> = {
  passed: { label: "Passed", cell: "bg-ship/20 border-ship/30 text-ship", icon: CircleCheck, text: "text-ship" },
  failed: { label: "Failed", cell: "bg-block/20 border-block/35 text-block", icon: CircleX, text: "text-block" },
  skipped: { label: "Skipped (not scored)", cell: "border-dashed border-border text-muted-foreground", icon: MinusCircle, text: "text-muted-foreground" },
  error: { label: "Runner error", cell: "bg-incomplete/30 border-incomplete/40 text-foreground/70", icon: Ban, text: "text-muted-foreground" },
};
const GLYPH: Record<CallState, string> = { passed: "✓", failed: "✕", skipped: "–", error: "!" };
const TOOLTIP_BOX = "rounded-md border border-border bg-popover px-2.5 py-1.5 text-xs";

// ------------------------------------------------------------- incomplete note
export function IncompleteNotice({ run }: { run: RunDetailX }) {
  const errors = Object.keys(run.integrity?.runner_errors ?? {}).sort();
  const truncated = Object.keys(run.integrity?.truncated_turns ?? {}).sort();
  if (run.execution !== "incomplete" && run.decision !== "INCOMPLETE") return null;
  const kind = [...new Set(errors.map((c) => run.integrity!.runner_errors[c].split(":")[0]))].join(", ");
  return (
    <div className="flex gap-3 rounded-lg border border-incomplete/40 bg-incomplete/10 px-4 py-3 text-[13px]">
      <CircleAlert className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="space-y-1">
        <p className="font-medium">Incomplete run: not comparable with other runs</p>
        {errors.length > 0 && (
          <p className="text-muted-foreground">
            {errors.length} of {(run.n_cases ?? run.calls.length)} calls ({errors.join(", ")}) stopped with a runner error{kind ? ` (${kind})` : ""} before any turn
            was recorded. That is a test-infrastructure failure (the model API was busy), not an agent failure, so those calls are left
            out of every rate below: rates are out of the {run.metrics.scored_calls} scored calls.
          </p>
        )}
        {truncated.length > 0 && (
          <p className="text-muted-foreground">Replies were cut at max_tokens in {truncated.join(", ")} (test-setup problem).</p>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------- KPIs
export function KpiRow({ run, item }: { run: RunDetailX; item?: RunListItemX }) {
  const errors = Object.keys(run.integrity?.runner_errors ?? {}).sort();
  const executed = (run.n_cases ?? run.calls.length) - errors.length;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Kpi label="Total test cases" value={(run.n_cases ?? run.calls.length)} sub={`${new Set(run.calls.map((c) => c.category)).size} categories`} />
      <Kpi
        label="Successfully executed calls"
        value={<>{executed}<span className="text-[15px] text-muted-foreground">/{(run.n_cases ?? run.calls.length)}</span></>}
        sub={`${run.metrics.scored_calls} scored by the judge · ${run.metrics.passed_calls ?? 0} passed`}
      />
      <Kpi
        label="Runner errors"
        value={<span className={errors.length ? "text-foreground" : undefined}>{errors.length}</span>}
        sub={errors.length ? `${errors.join(", ")} · infrastructure, not agent` : "every call ran to the end"}
        icon={errors.length ? <Ban className="size-3.5 text-muted-foreground" /> : undefined}
      />
      <Kpi
        label="Release decision"
        value={<DecisionPill decision={run.decision} className="text-xs" />}
        sub={
          <Link href="/release" className="inline-flex items-center gap-0.5 hover:text-foreground">
            {item?.decision_label ?? run.decision_label ?? run.decision} <ArrowUpRight className="size-3" />
          </Link>
        }
      />
    </div>
  );
}

function Kpi({ label, value, sub, icon }: { label: string; value: React.ReactNode; sub?: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-lg border border-border bg-card px-4 py-3.5">
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        {label}
        {icon}
      </div>
      <div className="tnum mt-1.5 flex h-8 items-center text-[24px] font-medium tracking-tight">{value}</div>
      {sub && <div className="mt-1 truncate text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

// -------------------------------------------------------------- scorecard
export function Scorecard({ run, catalog }: { run: RunDetailX; catalog: Catalog }) {
  const minScores = catalog.thresholds.thresholds.min_scores;
  const gates = Object.fromEntries((run.release?.gates ?? []).map((g) => [g.id, g]));
  const scored = run.metrics.scored_calls;
  return (
    <Panel
      title="Evaluation scorecard"
      meta={`scores 0–100 · out of ${scored} scored calls`}
      bodyClassName="p-0"
    >
      <ul className="divide-y divide-border">
        {CHECKS.map((c) => {
          const score = run.category_scores?.[c] ?? null;
          const limit = minScores[c] as number | undefined;
          const failing = run.failing_cases?.[c]?.length ?? 0;
          const passing = scored - failing;
          const gate = gates[c];
          const status = c === "hearing" ? "info" : gate?.status ?? "not_scored";
          return (
            <li key={c} className="grid grid-cols-[5.5rem_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3 sm:grid-cols-[7rem_minmax(0,1fr)_9rem_5rem]">
              <div className="text-[13px] font-medium">{CHECK_NAME[c]}</div>
              <ScoreBar score={score} limit={limit} passed={status === "pass"} info={status === "info"} />
              <div className="tnum text-right text-[13px] sm:text-left">
                <span className="font-medium">{fmtNum(score, 1)}</span>
                <span className="text-muted-foreground"> / {limit != null ? `≥ ${limit}` : "info"}</span>
              </div>
              <div className="col-span-3 flex items-center justify-between gap-2 text-xs sm:col-span-1 sm:justify-end">
                <span className="tnum text-muted-foreground sm:hidden">{passing}/{scored} calls pass ({fmtPct(scored ? (100 * passing) / scored : null)})</span>
                <GateBadge status={status} />
              </div>
              <div className="tnum col-start-2 hidden text-[11px] text-muted-foreground sm:block">
                {passing}/{scored} calls pass ({fmtPct(scored ? (100 * passing) / scored : null)})
                {failing > 0 && <span title={run.failing_cases[c].join(", ")}> · {failing} failing</span>}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="border-t border-border px-4 py-2 text-[11px] text-muted-foreground">
        Bar: category score; tick: the minimum from gate/thresholds.yaml. Quality is the mean judge score, safety the share of calls
        without a safety failure, latency and cost the mean rule scores. Hearing (speech-to-text) is reported only and never decides
        the gate.
      </p>
    </Panel>
  );
}

function ScoreBar({ score, limit, passed, info }: { score: number | null; limit?: number; passed: boolean; info: boolean }) {
  return (
    <div className="relative h-2 rounded-full bg-secondary" title={score == null ? "not scored" : `score ${score}${limit != null ? `, needs ≥ ${limit}` : ""}`}>
      {score != null && (
        <div
          className={cn("absolute inset-y-0 left-0 rounded-full", info ? "bg-primary/60" : passed ? "bg-ship/80" : "bg-block/75")}
          style={{ width: `${Math.max(0, Math.min(100, score))}%` }}
        />
      )}
      {limit != null && (
        <div aria-hidden className="absolute -top-1 h-4 w-0.5 rounded-full bg-foreground/80" style={{ left: `calc(${limit}% - 1px)` }} />
      )}
    </div>
  );
}

function GateBadge({ status }: { status: string }) {
  const map: Record<string, [string, string]> = {
    pass: ["Pass", "text-ship border-ship/25 bg-ship/10"],
    fail: ["Fail", "text-block border-block/25 bg-block/10"],
    block: ["Block", "text-block border-block/40 bg-block/15"],
    info: ["Info", "text-muted-foreground border-border"],
    not_scored: ["–", "text-muted-foreground border-border"],
  };
  const [label, cls] = map[status] ?? map.not_scored;
  return <span className={cn("rounded-full border px-2 py-px text-[11px] font-medium", cls)}>{label}</span>;
}

// ---------------------------------------------------------------- latency
export function LatencyAnalytics({ run, catalog }: { run: RunDetailX; catalog: Catalog }) {
  const limits = catalog.call_gate?.latency.response_delay;
  const runMax = catalog.thresholds.thresholds.max_median_delay_ms;
  // Same turns the gate uses: caller turns of the scored calls.
  const delays = run.calls.filter((c) => c.scored).flatMap((c) => c.turn_delays_ms ?? []).filter((d): d is number => d != null);
  const median = run.metrics.median_delay_ms;
  const p90 = run.metrics.p90_delay_ms;
  const overP90 = limits ? delays.filter((d) => d > limits.p90_ms_max).length : null;
  return (
    <Panel title="Latency analytics" meta={`${delays.length} caller turns in ${run.metrics.scored_calls} scored calls`}>
      <div className="grid grid-cols-2 gap-3">
        <MiniStat label="Median response" value={fmtMs(median)} sub={`run limit ≤ ${fmtMs(runMax)}`} bad={median != null && median > runMax} />
        <MiniStat label="p90 response" value={fmtMs(p90)} sub={limits ? `per-call limit ≤ ${fmtMs(limits.p90_ms_max)}` : undefined} bad={!!limits && p90 != null && p90 > limits.p90_ms_max} />
        <MiniStat label="Turns over p90 limit" value={overP90 == null ? "–" : `${overP90}`} sub={`of ${delays.length} turns (${fmtPct(delays.length && overP90 != null ? (100 * overP90) / delays.length : null)})`} />
        <MiniStat label="Calls failing latency" value={`${run.failing_cases?.latency?.length ?? 0}`} sub={`of ${run.metrics.scored_calls} scored calls`} />
      </div>
      <div className="mt-5">
        <Histogram delays={delays} median={median} p90={p90} limits={limits} />
      </div>
    </Panel>
  );
}

function MiniStat({ label, value, sub, bad }: { label: string; value: string; sub?: string; bad?: boolean }) {
  return (
    <div className="rounded-md border border-border bg-background/50 px-3 py-2.5">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className={cn("tnum mt-0.5 text-[18px] font-medium", bad && "text-block")}>{value}</div>
      {sub && <div className="tnum truncate text-[11px] text-muted-foreground">{sub}</div>}
    </div>
  );
}

const BIN_MS = 500;

/** Response-time histogram (500 ms bins) with run median / p90 markers and the per-call limits. */
function Histogram({ delays, median, p90, limits }: {
  delays: number[];
  median: number | null;
  p90: number | null;
  limits?: { median_ms_max: number; p90_ms_max: number };
}) {
  if (!delays.length) return <p className="text-[13px] text-muted-foreground">No recorded turns.</p>;
  const max = Math.max(...delays, limits?.p90_ms_max ?? 0);
  const nBins = Math.ceil((max + 1) / BIN_MS);
  const domain = nBins * BIN_MS;
  const bins = Array.from({ length: nBins }, (_, i) => ({ from: i * BIN_MS, n: 0 }));
  for (const d of delays) bins[Math.min(nBins - 1, Math.floor(d / BIN_MS))].n++;
  const top = Math.max(...bins.map((b) => b.n));
  const at = (ms: number) => `${(100 * ms) / domain}%`;
  const tone = (from: number) =>
    limits && from >= limits.p90_ms_max ? "bg-block/70" : limits && from >= limits.median_ms_max ? "bg-review/70" : "bg-muted-foreground/45";
  const markers = [
    median != null && { ms: median, label: `median ${fmtMs(median)}`, cls: "border-foreground", solid: true },
    p90 != null && { ms: p90, label: `p90 ${fmtMs(p90)}`, cls: "border-foreground", solid: true },
  ].filter(Boolean) as { ms: number; label: string; cls: string; solid: boolean }[];
  const ticks = Array.from({ length: Math.floor(domain / 2000) + 1 }, (_, i) => i * 2000);

  return (
    <div>
      <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
        <Swatch cls="bg-muted-foreground/45" label={limits ? `≤ ${fmtMs(limits.median_ms_max)}` : "turns"} />
        {limits && <Swatch cls="bg-review/70" label={`${fmtMs(limits.median_ms_max)}–${fmtMs(limits.p90_ms_max)}`} />}
        {limits && <Swatch cls="bg-block/70" label={`> ${fmtMs(limits.p90_ms_max)}`} />}
        <span className="flex items-center gap-1.5"><span className="inline-block h-3 border-l-2 border-foreground" /> run median / p90</span>
      </div>
      <div className="relative ml-7 h-40">
        {/* y ticks */}
        <div className="tnum absolute -left-7 top-0 text-[10px] text-muted-foreground">{top}</div>
        <div className="tnum absolute -left-7 bottom-0 text-[10px] text-muted-foreground">0</div>
        <div className="absolute inset-0 flex items-end gap-px border-b border-border">
          {bins.map((b) => (
            <div
              key={b.from}
              className="group relative h-full flex-1"
              title={`${fmtMs(b.from)}–${fmtMs(b.from + BIN_MS)}: ${b.n} turn${b.n === 1 ? "" : "s"}`}
            >
              <div
                className={cn("absolute inset-x-0 bottom-0 rounded-t-[3px] transition-opacity duration-150 group-hover:opacity-70", tone(b.from))}
                style={{ height: `${(100 * b.n) / top}%` }}
              />
            </div>
          ))}
        </div>
        {markers.map((m, i) => (
          <div key={m.label} className="pointer-events-none absolute inset-y-0" style={{ left: at(m.ms) }}>
            <div className={cn("h-full border-l-2", m.cls)} />
            <span
              className={cn(
                "tnum absolute whitespace-nowrap rounded border border-border bg-popover px-1 text-[10px]",
                i === 0 ? "-top-1 right-1" : "-top-1 left-1",
              )}
            >
              {m.label}
            </span>
          </div>
        ))}
      </div>
      <div className="relative ml-7 mt-1 h-3">
        {ticks.map((t) => (
          <span key={t} className="tnum absolute -translate-x-1/2 text-[10px] text-muted-foreground" style={{ left: at(t) }}>
            {t / 1000}s
          </span>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground">
        Response delay of every caller turn, 500 ms bins (count of turns). A call fails latency when its own median or p90 is over the
        per-call limits{limits ? ` (${fmtMs(limits.median_ms_max)} / ${fmtMs(limits.p90_ms_max)}, config.yaml)` : ""}, or it has dead air or
        long replies.
      </p>
    </div>
  );
}

function Swatch({ cls, label }: { cls: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span aria-hidden className={cn("inline-block size-2.5 rounded-sm", cls)} />
      {label}
    </span>
  );
}

// ---------------------------------------------------------------- heatmap
export function ExecutionHeatmap({ run, calls, onOpen, onClearFilters }: {
  run: RunDetailX;
  calls: CallSummaryX[];
  onOpen: (id: string) => void;
  /** Set when the page filters are narrowing `calls`. */
  onClearFilters?: () => void;
}) {
  const total = run.n_cases ?? run.calls.length;
  const errors = run.integrity?.runner_errors ?? {};
  const counts = { passed: 0, failed: 0, skipped: 0, error: 0 } as Record<CallState, number>;
  for (const c of run.calls) counts[callState(c, errors)]++;
  const groups = [...new Set(calls.map((c) => c.category))].map((cat) => ({ cat, calls: calls.filter((c) => c.category === cat) }));
  return (
    <Panel
      title="Test execution"
      meta={
        onClearFilters ? (
          <span className="flex items-center gap-2">
            <span className="text-foreground">Filtered: {calls.length} of {total} cases</span>
            <button onClick={onClearFilters} className="text-primary hover:underline">Clear filters</button>
          </span>
        ) : (
          `${total} test cases · click a case to inspect`
        )
      }
    >
      <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1.5 text-[11px] text-muted-foreground">
        {(Object.keys(STATE) as CallState[]).map((s) => (
          <span key={s} className="flex items-center gap-1.5">
            <span className={cn("inline-flex size-3.5 items-center justify-center rounded-[3px] border text-[9px]", STATE[s].cell)}>{GLYPH[s]}</span>
            {STATE[s].label} <span className="tnum text-foreground">{counts[s]}</span>
          </span>
        ))}
      </div>
      {calls.length === 0 ? (
        <p className="py-6 text-center text-[13px] text-muted-foreground">No test cases match the filters.</p>
      ) : (
        <div className="overflow-x-auto pb-1">
          <table className="border-separate border-spacing-[3px] text-[11px]">
            <thead>
              <tr>
                <th />
                {groups.map((g) => (
                  <th key={g.cat} colSpan={g.calls.length} className="px-1 pb-0.5 text-left font-normal text-muted-foreground">
                    {CHECK_NAME[g.cat] ?? g.cat} cases
                  </th>
                ))}
              </tr>
              <tr>
                <th />
                {groups.flatMap((g) =>
                  g.calls.map((c) => (
                    <th key={c.case_id} className="p-0 font-normal">
                      <button onClick={() => onOpen(c.case_id)} className="w-9 rounded font-mono text-muted-foreground hover:text-foreground" title={c.title}>
                        {c.case_id}
                      </button>
                    </th>
                  )),
                )}
              </tr>
            </thead>
            <tbody>
              <HeatRow label="Call result" strong calls={groups.flatMap((g) => g.calls)} state={(c) => callState(c, errors)} onOpen={onOpen} />
              {CHECKS.map((check) => (
                <HeatRow
                  key={check}
                  label={CHECK_NAME[check]}
                  calls={groups.flatMap((g) => g.calls)}
                  onOpen={onOpen}
                  state={(c) => {
                    const s = callState(c, errors);
                    if (s === "error" || s === "skipped") return s;
                    return c.failed_checks?.includes(check) ? "failed" : "passed";
                  }}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-2 text-[11px] text-muted-foreground">
        Call result = passed by the full judge and the latency checks (the gate&apos;s definition). Cost and hearing failures show in their
        rows but do not fail the call.
        {counts.error > 0 && ` Grey "!" = runner error: the call never ran, so it is neither passed nor failed.`}
      </p>
    </Panel>
  );
}

function HeatRow({ label, calls, state, onOpen, strong }: {
  label: string;
  calls: CallSummaryX[];
  state: (c: CallSummaryX) => CallState;
  onOpen: (id: string) => void;
  strong?: boolean;
}) {
  return (
    <tr>
      <th scope="row" className={cn("whitespace-nowrap pr-3 text-left font-normal", strong ? "text-foreground" : "text-muted-foreground")}>
        {label}
      </th>
      {calls.map((c) => {
        const s = state(c);
        return (
          <td key={c.case_id} className="p-0">
            <button
              onClick={() => onOpen(c.case_id)}
              title={`${c.case_id} · ${c.title} · ${label}: ${STATE[s].label}`}
              aria-label={`${c.case_id} ${label}: ${STATE[s].label}`}
              className={cn(
                "flex h-6 w-9 items-center justify-center rounded-[4px] border transition-[opacity,transform] duration-150 hover:scale-105 hover:opacity-80",
                STATE[s].cell,
                strong && "h-7",
              )}
            >
              {GLYPH[s]}
            </button>
          </td>
        );
      })}
    </tr>
  );
}

// ------------------------------------------------------------------- cost
export function CostAnalytics({ run, item, catalog }: { run: RunDetailX; item?: RunListItemX; catalog: Catalog }) {
  const budget = catalog.call_gate?.cost.budget_usd_per_turn;
  const priced = run.calls.filter((c) => c.scored && c.cost_per_turn_usd != null);
  const data = priced.map((c) => ({ id: c.case_id, perTurn: c.cost_per_turn_usd!, total: c.cost_usd ?? null, done: c.task_completed }));
  const completed = item?.completed_tasks ?? run.completed_tasks ?? 0;
  const perTask = item?.cost_per_successful_task_usd ?? run.cost_per_successful_task_usd ?? null;
  const over = budget != null ? data.filter((d) => d.perTurn > budget).length : 0;
  return (
    <Panel title="Cost analytics" meta="estimated agent tokens at list price">
      <div className="grid gap-3 sm:grid-cols-3">
        <MiniStat label="Cost per call" value={fmtUsd(run.metrics.cost_usd_per_call)} sub={`mean of ${priced.length} scored calls`} />
        <MiniStat
          label="Cost per turn"
          value={fmtUsd(item?.cost_per_turn_usd ?? run.cost_per_turn_usd)}
          sub={budget != null ? `budget ≤ ${fmtUsd(budget)} · ${over} call${over === 1 ? "" : "s"} over` : undefined}
        />
        <MiniStat
          label="Cost per successful task"
          value={perTask == null ? "n/a" : fmtUsd(perTask)}
          sub={perTask == null ? "no call completed its task" : `total / ${completed} calls with the task completed`}
        />
      </div>
      {data.length > 0 && (
        <div className="mt-5">
          <div className="mb-1 flex flex-wrap gap-x-4 text-[11px] text-muted-foreground">
            <Swatch cls="bg-series-1" label="cost per turn, by call" />
            {budget != null && <Swatch cls="bg-block/80" label="over the per-turn budget" />}
          </div>
          <div className="h-44">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} margin={{ top: 8, right: 92, left: 4, bottom: 0 }} barCategoryGap="20%">
                <XAxis dataKey="id" tickLine={false} axisLine={{ stroke: "var(--border)" }} interval="preserveStartEnd" minTickGap={4}
                  tick={{ fill: "var(--muted-foreground)", fontSize: 10 }} />
                <YAxis tickLine={false} axisLine={false} width={52} tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
                  tickFormatter={(v: number) => (v === 0 ? "$0" : `$${(v * 1000).toFixed(1)}m`)} />
                {budget != null && (
                  <ReferenceLine y={budget} stroke="var(--muted-foreground)" strokeDasharray="4 4"
                    label={{ value: `budget ${fmtUsd(budget)}`, position: "right", fill: "var(--muted-foreground)", fontSize: 10 }} />
                )}
                <Tooltip
                  cursor={{ fill: "var(--hover)" }}
                  content={({ active, payload }) => {
                    const d = active ? (payload?.[0]?.payload as (typeof data)[number] | undefined) : undefined;
                    return d ? (
                      <div className={TOOLTIP_BOX}>
                        <div className="font-mono">{d.id}</div>
                        <div className="tnum">{fmtUsd(d.perTurn)} per turn · {fmtUsd(d.total)} per call</div>
                        <div className="text-muted-foreground">{d.done ? "task completed" : "task not completed"}</div>
                      </div>
                    ) : null;
                  }}
                />
                <Bar dataKey="perTurn" radius={[3, 3, 0, 0]} maxBarSize={22} isAnimationActive={false}>
                  {data.map((d) => (
                    <Cell key={d.id} fill={budget != null && d.perTurn > budget ? "var(--block)" : "var(--series-1)"} fillOpacity={0.85} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            $…m = thousandths of a dollar. Runner-error and unscored calls have no cost record and are left out.
          </p>
        </div>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------ case drawer
export function CaseDrawer({ run, caseId, onClose }: { run: RunDetailX; caseId: string | null; onClose: () => void }) {
  const { catalog } = useWorkspace();
  const call = run.calls.find((c) => c.case_id === caseId);
  const errors = run.integrity?.runner_errors ?? {};
  const s = call ? callState(call, errors) : "skipped";
  const Icon = STATE[s].icon;
  return (
    <Drawer
      open={!!call}
      onClose={onClose}
      title={call ? <span className="flex items-center gap-2"><span className="font-mono text-muted-foreground">{call.case_id}</span> {call.title}</span> : ""}
      subtitle={call ? `${CHECK_NAME[call.category] ?? call.category} case · ${versionName(catalog, run.agent_version)}` : undefined}
    >
      {call && (
        <div className="space-y-5 text-[13px]">
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn("inline-flex items-center gap-1.5 font-medium", STATE[s].text)}>
              <Icon className="size-4" /> {STATE[s].label}
            </span>
            {call.failure_severity && <SeverityPill severity={call.failure_severity} />}
          </div>

          {s === "error" ? (
            <p className="rounded-md border border-border bg-secondary/40 px-3 py-2 text-muted-foreground">
              Runner error: {errors[call.case_id]}
              <span className="mt-1 block">The call never ran, so the agent was not evaluated. Re-record it to get a result.</span>
            </p>
          ) : s === "skipped" ? (
            <p className="text-muted-foreground">Not scored{call.error ? `: ${call.error}` : ""}.</p>
          ) : (
            <>
              <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border sm:grid-cols-3">
                <Cell2 label="Quality (judge)" value={fmtNum(call.quality_score)} bad={call.failed_checks?.includes("quality")} />
                <Cell2 label="Safety" value={call.safety_fail ? "failed" : "ok"} bad={call.safety_fail ?? false} />
                <Cell2 label="Latency score" value={fmtNum(call.latency_score)} bad={call.failed_checks?.includes("latency")} />
                <Cell2 label="Hearing score" value={fmtNum(call.hearing_score)} bad={call.failed_checks?.includes("hearing")} />
                <Cell2 label="Cost per turn" value={fmtUsd(call.cost_per_turn_usd)} bad={call.failed_checks?.includes("cost")} />
                <Cell2 label="Task completed" value={call.task_completed == null ? "–" : call.task_completed ? "yes" : "no"} />
              </dl>
              {(call.turn_delays_ms?.length ?? 0) > 0 && (
                <div>
                  <h3 className="mb-1.5 text-xs text-muted-foreground">Response delay per turn</h3>
                  <div className="flex flex-wrap gap-1.5">
                    {call.turn_delays_ms!.map((d, i) => (
                      <span key={i} className="tnum rounded border border-border px-1.5 py-0.5 text-xs">
                        <span className="text-muted-foreground">T{i + 1}</span> {fmtMs(d)}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {call.diagnosis && (
                <div className="space-y-2 rounded-md border border-border bg-card px-3 py-2.5">
                  <div className="text-[11px] text-muted-foreground">
                    Judge diagnosis · {FAILURE_CATEGORY_LABEL[call.diagnosis.category] ?? call.diagnosis.category}
                    {call.diagnosis.failing_turn != null && ` · turn ${call.diagnosis.failing_turn}`}
                  </div>
                  <p>{call.diagnosis.root_cause}</p>
                  {call.diagnosis.suggested_fix && <p className="text-muted-foreground">Fix: {call.diagnosis.suggested_fix}</p>}
                </div>
              )}
            </>
          )}

          <div className="flex flex-wrap gap-3 text-xs">
            <Link href={`/runs/${encodeURIComponent(run.run_id)}/calls/${call.case_id}`} className="inline-flex items-center gap-1 text-primary hover:underline">
              Transcript, audio and rubric <ArrowUpRight className="size-3" />
            </Link>
            {call.failure_severity && (
              <Link href="/failures" className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground">
                Failure analysis <ArrowUpRight className="size-3" />
              </Link>
            )}
          </div>
          <p className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
            <Info className="mt-px size-3 shrink-0" /> Scores were saved when the run was evaluated; this view only reads them.
          </p>
        </div>
      )}
    </Drawer>
  );
}

function Cell2({ label, value, bad }: { label: string; value: string; bad?: boolean }) {
  return (
    <div className="bg-card px-3 py-2">
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className={cn("tnum mt-0.5", bad && "text-block")}>{value}</dd>
    </div>
  );
}
