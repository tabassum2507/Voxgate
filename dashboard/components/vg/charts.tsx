"use client";

// Focused charts over saved run results. Every value is read from the API / static
// export; nothing is estimated or filled in. Style: muted axes, no grid, thin marks,
// status colours (ship / review / block) only where they mean pass / warn / fail.
import {
  Bar,
  BarChart,
  LabelList,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { CHECK_NAME, fmtMs, fmtShort, versionName } from "@/lib/vg";
import { useWorkspace } from "@/lib/workspace";
import { cn } from "@/lib/utils";
import type { Catalog, RunDetailX, RunListItemX, ThresholdCheck } from "@/lib/types";

const AXIS_TICK = { fill: "var(--muted-foreground)", fontSize: 11 };
const TOOLTIP_BOX = "rounded-md border border-border bg-popover px-2.5 py-1.5 text-xs shadow-none";
export const CHART_CHECKS = ["quality", "safety", "latency", "cost", "hearing"] as const;
const SERIES = ["var(--series-1)", "var(--series-2)"];

// ------------------------------------------------------ 1. run comparison
/**
 * Grouped bars: % of scored calls passing each check, one bar per run (oldest first,
 * so a run keeps its colour). Two validated series colours, so at most two runs.
 */
export function RunComparisonChart({ runs }: { runs: RunListItemX[] }) {
  const { catalog } = useWorkspace();
  const name = (r: RunListItemX) => versionName(catalog, r.agent_version);
  const scored = runs.filter((r) => r.scored_calls > 0 && r.category_passed);
  const shown = scored.slice(0, 2).reverse(); // newest two, drawn oldest first
  if (!shown.length) return <p className="text-[13px] text-muted-foreground">No scored runs yet.</p>;
  const data = CHART_CHECKS.map((c) => {
    const row: Record<string, string | number> = { check: CHECK_NAME[c] };
    for (const r of shown) {
      row[r.run_id] = Math.round((1000 * r.category_passed![c]) / r.scored_calls) / 10;
      row[`${r.run_id}__n`] = `${r.category_passed![c]}/${r.scored_calls} calls`;
    }
    return row;
  });
  const judges = new Set(shown.map((r) => r.judge_model ?? "unknown"));
  const incomplete = shown.filter((r) => r.execution === "incomplete" || r.unscored_calls > 0);

  return (
    <div>
      <Legend items={shown.map((r, i) => ({ id: r.run_id, label: name(r), sub: `${fmtShort(r.date)} · ${r.scored_calls} scored`, color: SERIES[i] }))} />
      <div className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 16, right: 4, left: -18, bottom: 0 }} barGap={2} barCategoryGap="24%">
            <XAxis dataKey="check" tickLine={false} axisLine={{ stroke: "var(--border)" }} tick={AXIS_TICK} />
            <YAxis domain={[0, 100]} ticks={[0, 50, 100]} unit="%" tickLine={false} axisLine={false} tick={AXIS_TICK} />
            <Tooltip
              cursor={{ fill: "var(--hover)" }}
              content={({ active, payload, label }) =>
                active && payload?.length ? (
                  <div className={TOOLTIP_BOX}>
                    <div className="mb-1 font-medium">{label}</div>
                    {payload.map((p) => {
                      const id = String(p.dataKey);
                      const run = shown.find((r) => r.run_id === id);
                      return (
                        <div key={id} className="flex items-center gap-2">
                          <span className="inline-block size-2 rounded-sm" style={{ background: String(p.color) }} />
                          <span className="text-muted-foreground">{run ? name(run) : id}</span>
                          <span className="tnum ml-auto pl-3">{String((p.payload as Record<string, unknown>)[`${id}__n`])}</span>
                        </div>
                      );
                    })}
                  </div>
                ) : null
              }
            />
            {shown.map((r, i) => (
              <Bar key={r.run_id} dataKey={r.run_id} fill={SERIES[i]} radius={[4, 4, 0, 0]} maxBarSize={28} minPointSize={2} isAnimationActive={false}>
                <LabelList dataKey={r.run_id} position="top" formatter={(v) => `${v}%`} style={{ fill: "var(--muted-foreground)", fontSize: 10 }} />
              </Bar>
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-2 space-y-0.5 text-[11px] text-muted-foreground">
        <p>% of scored calls passing each check. Hover a bar for the call counts.</p>
        {judges.size > 1 && (
          <p className="text-review">
            Judges differ ({shown.map((r) => `${name(r)}: ${r.judge_model ?? "unknown"}`).join(", ")}): results not directly comparable.
          </p>
        )}
        {incomplete.map((r) => (
          <p key={r.run_id}>
            {name(r)} is {r.decision === "INCOMPLETE" ? "INCOMPLETE" : "partly scored"}: {r.unscored_calls} call
            {r.unscored_calls === 1 ? "" : "s"} not scored
            {r.execution_notes?.length ? ` (${r.execution_notes.join("; ")})` : ""}; its bars are out of {r.scored_calls} calls.
          </p>
        ))}
        {scored.length > 2 && <p>Showing the two most recent scored runs.</p>}
      </div>
    </div>
  );
}

function Legend({ items }: { items: { id: string; label: string; sub?: string; color: string }[] }) {
  return (
    <ul className="mb-1 flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {items.map((it) => (
        <li key={it.id} className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block size-2.5 rounded-sm" style={{ background: it.color }} />
          <span className="text-foreground">{it.label}</span>
          {it.sub && <span className="text-muted-foreground">{it.sub}</span>}
        </li>
      ))}
    </ul>
  );
}

// ------------------------------------------------------ 3. latency strip
interface TurnPoint {
  x: number;
  y: number;
  caseId: string;
  turn: number;
  band: "ok" | "over_median" | "over_p90";
}

const BAND_COLOR = { ok: "var(--muted-foreground)", over_median: "var(--review)", over_p90: "var(--block)" };

/** One dot per caller turn's response delay, grouped by call; dashed lines at the config.yaml limits. */
export function LatencyStrip({ run, catalog, height = 220 }: { run: RunDetailX; catalog: Catalog; height?: number }) {
  const limits = catalog.call_gate?.latency.response_delay;
  const errors = run.integrity?.runner_errors ?? {};
  const calls = run.calls;
  const points: TurnPoint[] = [];
  calls.forEach((c, i) => {
    const delays = c.turn_delays_ms ?? [];
    delays.forEach((d, k) => {
      if (d == null) return;
      const spread = delays.length > 1 ? (k / (delays.length - 1) - 0.5) * 0.5 : 0;
      const band = limits && d > limits.p90_ms_max ? "over_p90" : limits && d > limits.median_ms_max ? "over_median" : "ok";
      points.push({ x: i + spread, y: d, caseId: c.case_id, turn: k + 1, band });
    });
  });
  if (!points.length) return <p className="text-[13px] text-muted-foreground">No recorded turns in this run.</p>;
  const step = 2500;
  const yMax = Math.ceil((Math.max(...points.map((p) => p.y), limits?.p90_ms_max ?? 0) + 1) / step) * step;
  const yTicks = Array.from({ length: yMax / step + 1 }, (_, i) => i * step);
  const empty = calls.filter((c) => !(c.turn_delays_ms ?? []).length).map((c) => c.case_id);
  const counts = { over_p90: 0, over_median: 0, ok: 0 };
  for (const p of points) counts[p.band]++;

  return (
    <div>
      <ul className="mb-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
        <LegendDot color={BAND_COLOR.ok} label={`within ${limits ? fmtMs(limits.median_ms_max) : "limit"} (${counts.ok})`} />
        {limits && <LegendDot color={BAND_COLOR.over_median} label={`over ${fmtMs(limits.median_ms_max)} (${counts.over_median})`} />}
        {limits && <LegendDot color={BAND_COLOR.over_p90} label={`over ${fmtMs(limits.p90_ms_max)} (${counts.over_p90})`} />}
      </ul>
      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <ScatterChart margin={{ top: 8, right: 80, left: -12, bottom: 0 }}>
            <XAxis
              type="number"
              dataKey="x"
              domain={[-0.6, calls.length - 0.4]}
              ticks={calls.map((_, i) => i)}
              tickFormatter={(i: number) => calls[i]?.case_id ?? ""}
              interval="preserveStartEnd"
              minTickGap={6}
              tickLine={false}
              axisLine={{ stroke: "var(--border)" }}
              tick={{ ...AXIS_TICK, fontSize: 10 }}
            />
            <YAxis
              type="number"
              dataKey="y"
              domain={[0, yMax]}
              ticks={yTicks}
              tickFormatter={(v: number) => `${v / 1000}s`}
              tickLine={false}
              axisLine={false}
              tick={AXIS_TICK}
            />
            {limits && (
              <>
                <ReferenceLine y={limits.median_ms_max} stroke="var(--muted-foreground)" strokeDasharray="4 4" strokeOpacity={0.7}
                  label={{ value: `median ${fmtMs(limits.median_ms_max)}`, position: "right", fill: "var(--muted-foreground)", fontSize: 10 }} />
                <ReferenceLine y={limits.p90_ms_max} stroke="var(--muted-foreground)" strokeDasharray="4 4" strokeOpacity={0.7}
                  label={{ value: `p90 ${fmtMs(limits.p90_ms_max)}`, position: "right", fill: "var(--muted-foreground)", fontSize: 10 }} />
              </>
            )}
            <Tooltip
              cursor={false}
              content={({ active, payload }) => {
                const p = active ? (payload?.[0]?.payload as TurnPoint | undefined) : undefined;
                return p ? (
                  <div className={TOOLTIP_BOX}>
                    <span className="font-mono">{p.caseId}</span> · turn {p.turn} · <span className="tnum">{fmtMs(p.y)}</span>
                  </div>
                ) : null;
              }}
            />
            <Scatter
              data={points}
              isAnimationActive={false}
              shape={(props: { cx?: number; cy?: number; payload?: TurnPoint }) => (
                <circle cx={props.cx} cy={props.cy} r={4} fill={BAND_COLOR[props.payload?.band ?? "ok"]} fillOpacity={0.85} stroke="var(--card)" strokeWidth={1.5} />
              )}
            />
          </ScatterChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-1 text-[11px] text-muted-foreground">
        Response delay of every caller turn ({points.length} turns). Dashed lines: per-call median and p90 limits from config.yaml
        (a call fails latency when its own median or p90 is over them).
        {empty.length > 0 && (
          <> No turns for {empty.join(", ")}{empty.some((c) => errors[c]) ? " (runner error, nothing recorded)" : ""}.</>
        )}
      </p>
    </div>
  );
}

function LegendDot({ color, label }: { color: string; label: string }) {
  return (
    <li className="flex items-center gap-1.5">
      <span aria-hidden className="inline-block size-2 rounded-full" style={{ background: color }} />
      {label}
    </li>
  );
}

// ----------------------------------------------- 4. measured vs threshold
/** "At least" checks (scores, pass rate) vs "at most" checks (delay, failing cases). */
function atLeast(c: ThresholdCheck): boolean {
  return c.name.startsWith("min_") || c.name === "pass_rate";
}

/** Compact horizontal meter: fill to the measured value, a tick at the threshold. */
export function ThresholdMeter({ check, max }: { check: ThresholdCheck; max?: number }) {
  if (check.actual == null) return null;
  const scale = max ?? (atLeast(check) ? 100 : Math.max(check.limit, check.actual) * 1.15 || 1);
  const pct = (v: number) => `${Math.min(100, Math.max(0, (100 * v) / scale))}%`;
  return (
    <div className="mt-1" title={`${check.label}: measured ${check.actual}`}>
      <div className="relative h-1.5 rounded-full bg-secondary">
        <div
          className={cn("absolute inset-y-0 left-0 rounded-full", check.passed ? "bg-ship/80" : "bg-block/80")}
          style={{ width: pct(check.actual) }}
        />
        <div aria-hidden className="absolute -top-1 h-3.5 w-0.5 rounded-full bg-foreground/70" style={{ left: `calc(${pct(check.limit)} - 1px)` }} />
      </div>
      <div className="relative mt-0.5 h-3 text-[10px] text-muted-foreground">
        <span className="tnum absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `clamp(12px, ${pct(check.limit)}, calc(100% - 16px))` }}>
          {atLeast(check) ? "≥" : "≤"} {check.limit}
        </span>
      </div>
    </div>
  );
}
