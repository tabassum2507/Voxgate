"use client";

import Link from "next/link";
import { Fragment, useMemo, useState } from "react";
import { Ban, ChevronRight, CircleCheck, Search } from "lucide-react";
import {
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useRunDetail, useWorkspace } from "@/lib/workspace";
import {
  CHECK_NAME,
  fmtDate,
  fmtMs,
  fmtPct,
  fmtUsd,
  runLabel,
  versionName,
} from "@/lib/vg";
import { cn } from "@/lib/utils";
import type { Catalog, RunListItemX } from "@/lib/types";
import {
  DecisionPill,
  ErrorBlock,
  LoadingBlock,
  NoRuns,
  Panel,
  Select,
  Table,
  Td,
  Th,
} from "./ui";
import {
  CHECKS,
  CaseDrawer,
  CostAnalytics,
  ExecutionHeatmap,
  IncompleteNotice,
  KpiRow,
  LatencyAnalytics,
  Scorecard,
  callState,
  type CallState,
} from "./RunAnalytics";

const MIN_RUNS_FOR_TREND = 3;

export function Runs() {
  const { runs, catalog, runId, setRunId, error, loading } = useWorkspace();
  const detail = useRunDetail(runId);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [status, setStatus] = useState("all");
  const [openCase, setOpenCase] = useState<string | null>(null);
  // The filters narrow the Test execution panel, which sits below the fold: bring it into view.
  const showCases = () =>
    requestAnimationFrame(() =>
      document
        .getElementById("test-execution")
        ?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );

  const run = detail.data;
  const cases = useMemo(() => {
    if (!run) return [];
    const errors = run.integrity?.runner_errors ?? {};
    const q = query.trim().toLowerCase();
    return run.calls.filter(
      (c) =>
        (category === "all" || c.category === category) &&
        (status === "all" || callState(c, errors) === status) &&
        (!q || `${c.case_id} ${c.title}`.toLowerCase().includes(q)),
    );
  }, [run, query, category, status]);

  if (error) return <ErrorBlock message={error} />;
  if (loading || !runs || !catalog) return <LoadingBlock rows={8} />;
  const item = runs.find((r) => r.run_id === runId);

  return (
    <>
      <header className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <div className="text-xs text-muted-foreground">
            Runs <span className="mx-1 text-muted-foreground/50">/</span>{" "}
            Evaluation analytics
          </div>
          <h1 className="mt-1 text-[20px] font-semibold tracking-tight">
            Evaluation analytics
          </h1>
          <p className="mt-1 max-w-2xl text-[13px] text-muted-foreground">
            How the selected run did on every test call: scores against the
            release thresholds, response times, execution and cost.
          </p>
        </div>
        {runs.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <Select
              label="Selected run"
              value={runId ?? ""}
              onChange={setRunId}
              options={runs.map((r) => ({
                value: r.run_id,
                label: runLabel(r, catalog),
              }))}
              className="min-w-[17rem]"
            />
            <label className="relative flex items-center">
              <span className="sr-only">Search test cases and runs</span>
              <Search className="pointer-events-none absolute left-2 size-3.5 text-muted-foreground" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search cases or runs…"
                className="h-7 w-48 rounded-md border border-border bg-card pl-7 pr-2 text-xs outline-none transition-colors duration-150 placeholder:text-muted-foreground hover:bg-hover focus-visible:border-ring"
              />
            </label>
            <Select
              label="Case category"
              value={category}
              onChange={(v) => {
                setCategory(v);
                showCases();
              }}
              options={[
                { value: "all", label: "All categories" },
                ...["quality", "safety", "latency", "cost"].map((c) => ({
                  value: c,
                  label: `${CHECK_NAME[c]} cases`,
                })),
              ]}
            />
            <Select
              label="Result"
              value={status}
              onChange={(v) => {
                setStatus(v);
                showCases();
              }}
              options={[
                { value: "all", label: "All results" },
                ...(
                  ["passed", "failed", "error", "skipped"] as CallState[]
                ).map((s) => ({
                  value: s,
                  label:
                    s === "error"
                      ? "Runner error"
                      : s === "skipped"
                        ? "Skipped"
                        : s[0].toUpperCase() + s.slice(1),
                })),
              ]}
            />
          </div>
        )}
      </header>

      {!runs.length ? (
        <NoRuns />
      ) : detail.error ? (
        <ErrorBlock message={detail.error} />
      ) : detail.loading || !run ? (
        <LoadingBlock rows={8} />
      ) : (
        <div className="space-y-3">
          <IncompleteNotice run={run} />
          <KpiRow run={run} item={item} />
          {run.metrics.scored_calls === 0 ? (
            <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-[13px] text-muted-foreground">
              This run has no scored calls yet. Run{" "}
              <code className="font-mono text-xs">npm run eval</code> to score
              it.
            </p>
          ) : (
            <>
              <div className="grid gap-3 xl:grid-cols-2">
                <Scorecard run={run} catalog={catalog} />
                <LatencyAnalytics run={run} catalog={catalog} />
              </div>
              <div id="test-execution" className="scroll-mt-16">
                <ExecutionHeatmap
                  run={run}
                  calls={cases}
                  onOpen={setOpenCase}
                  onClearFilters={
                    query || category !== "all" || status !== "all"
                      ? () => {
                          setQuery("");
                          setCategory("all");
                          setStatus("all");
                        }
                      : undefined
                  }
                />
              </div>
              <CostAnalytics run={run} item={item} catalog={catalog} />
            </>
          )}
        </div>
      )}

      {runs.length > 0 && (
        <div className="mt-8">
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <h2 className="text-[14px] font-medium">Run history</h2>
            <span className="text-xs text-muted-foreground">
              {runs.length} run{runs.length === 1 ? "" : "s"} · newest first
            </span>
          </div>
          <PassRateTrend runs={runs} catalog={catalog} />
          <RunHistory runs={runs} query={query} />
        </div>
      )}

      {run && (
        <CaseDrawer
          run={run}
          caseId={openCase}
          onClose={() => setOpenCase(null)}
        />
      )}
    </>
  );
}

// ------------------------------------------------------------------ trend
/** Pass rate over time: only drawn once enough comparable history exists. */
function PassRateTrend({
  runs,
  catalog,
}: {
  runs: RunListItemX[];
  catalog: Catalog;
}) {
  const scored = runs.filter((r) => r.scored_calls > 0 && r.pass_rate != null);
  if (scored.length < MIN_RUNS_FOR_TREND)
    return (
      <p className="mb-3 text-[11px] text-muted-foreground">
        Trend charts appear once {MIN_RUNS_FOR_TREND} or more runs are scored (
        {scored.length} so far).
      </p>
    );
  const data = [...scored]
    .reverse()
    .map((r) => ({
      name: `${versionName(catalog, r.agent_version)} · ${fmtDate(r.date, true)}`,
      pass: r.pass_rate,
    }));
  return (
    <Panel
      title="Pass rate across runs"
      meta="% of scored calls passing"
      className="mb-3"
    >
      <div className="h-36">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart
            data={data}
            margin={{ top: 8, right: 12, left: -20, bottom: 0 }}
          >
            <XAxis
              dataKey="name"
              tickLine={false}
              axisLine={false}
              tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
            />
            <YAxis
              domain={[0, 100]}
              ticks={[0, 50, 100]}
              unit="%"
              tickLine={false}
              axisLine={false}
              tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
            />
            <Tooltip
              contentStyle={{
                background: "var(--popover)",
                border: "1px solid var(--border)",
                borderRadius: 6,
                fontSize: 12,
              }}
            />
            <Line
              dataKey="pass"
              stroke="var(--series-1)"
              strokeWidth={2}
              dot={{ r: 4, strokeWidth: 0, fill: "var(--series-1)" }}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="text-[11px] text-muted-foreground">
        Incomplete runs are plotted from their scored calls only.
      </p>
    </Panel>
  );
}

// ---------------------------------------------------------------- history
function RunHistory({ runs, query }: { runs: RunListItemX[]; query: string }) {
  const { catalog, runId, setRunId } = useWorkspace();
  const [expanded, setExpanded] = useState<string | null>(null);
  const q = query.trim().toLowerCase();
  const shown = runs.filter(
    (r) =>
      !q ||
      `${r.run_id} ${versionName(catalog, r.agent_version)} ${r.agent_model ?? ""} ${r.judge_model ?? ""}`
        .toLowerCase()
        .includes(q),
  );
  return (
    <Table>
      <thead>
        <tr>
          <Th className="w-6" />
          <Th>Run</Th>
          <Th className="hidden md:table-cell">Started</Th>
          <Th className="hidden lg:table-cell">Agent model</Th>
          <Th className="hidden lg:table-cell">Judge model</Th>
          <Th className="hidden text-right sm:table-cell">Pass rate</Th>
          <Th className="hidden sm:table-cell">Execution</Th>
          <Th>Decision</Th>
        </tr>
      </thead>
      <tbody>
        {shown.length === 0 && (
          <tr>
            <td
              colSpan={8}
              className="px-3 py-6 text-center text-[13px] text-muted-foreground"
            >
              No runs match “{query}”.
            </td>
          </tr>
        )}
        {shown.map((r) => {
          const isOpen = expanded === r.run_id;
          const selected = r.run_id === runId;
          return (
            <Fragment key={r.run_id}>
              <tr
                onClick={() => setExpanded(isOpen ? null : r.run_id)}
                aria-expanded={isOpen}
                className={cn(
                  "cursor-pointer transition-colors duration-150 hover:bg-hover",
                  selected &&
                    "bg-secondary/60 shadow-[inset_2px_0_0_var(--primary)]",
                )}
              >
                <Td className="pr-0 text-muted-foreground">
                  <ChevronRight
                    className={cn(
                      "size-3.5 transition-transform duration-150",
                      isOpen && "rotate-90",
                    )}
                  />
                </Td>
                <Td>
                  <div>
                    {versionName(catalog, r.agent_version)}
                    {selected && (
                      <span className="ml-1.5 text-[11px] text-primary">
                        · analysing
                      </span>
                    )}
                  </div>
                  <div className="tnum text-[11px] text-muted-foreground md:hidden">
                    {fmtDate(r.date, true)}
                  </div>
                  <div className="font-mono text-[10px] text-muted-foreground/70">
                    {r.run_id}
                  </div>
                </Td>
                <Td className="tnum hidden whitespace-nowrap text-muted-foreground md:table-cell">
                  {fmtDate(r.date, true)}
                </Td>
                <Td className="hidden font-mono text-xs lg:table-cell">
                  {r.agent_model ?? "–"}
                </Td>
                <Td className="hidden font-mono text-xs lg:table-cell">
                  {r.judge_model ?? "–"}
                </Td>
                <Td className="tnum hidden text-right sm:table-cell">
                  {r.scored_calls ? (
                    <>
                      {fmtPct(r.pass_rate)}
                      <span className="block text-[11px] text-muted-foreground">
                        {r.passed_calls ?? 0}/{r.scored_calls} scored
                      </span>
                    </>
                  ) : (
                    "–"
                  )}
                </Td>
                <Td className="hidden sm:table-cell">
                  <Execution run={r} />
                </Td>
                <Td>
                  <DecisionPill decision={r.decision} />
                </Td>
              </tr>
              {isOpen && (
                <tr className="bg-background/40">
                  <td colSpan={8} className="px-4 py-4">
                    <RunExpanded
                      run={r}
                      selected={selected}
                      onAnalyse={() => setRunId(r.run_id)}
                    />
                  </td>
                </tr>
              )}
            </Fragment>
          );
        })}
      </tbody>
    </Table>
  );
}

function Execution({ run }: { run: RunListItemX }) {
  if (!run.execution) return <span className="text-muted-foreground">–</span>;
  const ok = run.execution === "complete";
  return (
    <span
      title={run.execution_notes?.join("\n") || undefined}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2 py-px text-[11px]",
        ok
          ? "border-border text-muted-foreground"
          : "border-incomplete/40 bg-incomplete/15 text-foreground/80",
      )}
    >
      {ok ? (
        <CircleCheck className="size-3 text-ship" />
      ) : (
        <Ban className="size-3" />
      )}
      {ok
        ? "Complete"
        : run.execution === "incomplete"
          ? "Incomplete"
          : "Not scored"}
    </span>
  );
}

function RunExpanded({
  run,
  selected,
  onAnalyse,
}: {
  run: RunListItemX;
  selected: boolean;
  onAnalyse: () => void;
}) {
  const notes = run.execution_notes ?? [];
  return (
    <div className="space-y-4 text-[13px]">
      {notes.length > 0 && (
        <ul className="space-y-0.5 text-xs text-muted-foreground">
          {notes.map((n) => (
            <li key={n} className="flex items-center gap-1.5">
              <Ban className="size-3" /> {n} (infrastructure, not the agent)
            </li>
          ))}
        </ul>
      )}
      <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-xs sm:grid-cols-4 lg:hidden">
        <Fact label="Agent model" value={run.agent_model} mono />
        <Fact label="Judge model" value={run.judge_model} mono />
        <Fact label="Started" value={fmtDate(run.date, true)} />
        <Fact label="Cases" value={String(run.n_cases)} />
      </dl>
      <div className="grid gap-4 md:grid-cols-3">
        <div>
          <h3 className="mb-1.5 text-xs text-muted-foreground">
            Calls passing each check ({run.scored_calls} scored)
          </h3>
          {run.category_passed ? (
            <ul className="space-y-1">
              {CHECKS.map((c) => {
                const passed = run.category_passed![c];
                const pct = run.scored_calls
                  ? (100 * passed) / run.scored_calls
                  : 0;
                return (
                  <li key={c} className="flex items-center gap-2">
                    <span className="w-16 text-xs">{CHECK_NAME[c]}</span>
                    <span className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-secondary">
                      <span
                        className="absolute inset-y-0 left-0 rounded-full bg-primary/70"
                        style={{ width: `${pct}%` }}
                      />
                    </span>
                    <span className="tnum w-12 text-right text-xs">
                      {passed}
                      <span className="text-muted-foreground">
                        /{run.scored_calls}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">Not scored yet.</p>
          )}
        </div>
        <div>
          <h3 className="mb-1.5 text-xs text-muted-foreground">Latency</h3>
          <dl className="space-y-1 text-xs">
            <Row
              label="Median response delay"
              value={fmtMs(run.median_delay_ms)}
            />
            <Row label="p90 response delay" value={fmtMs(run.p90_delay_ms)} />
            <Row
              label="Calls failing latency"
              value={
                run.failing_cases
                  ? `${run.failing_cases.latency.length} of ${run.scored_calls}`
                  : "–"
              }
            />
          </dl>
        </div>
        <div>
          <h3 className="mb-1.5 text-xs text-muted-foreground">
            Cost (estimated, agent tokens)
          </h3>
          <dl className="space-y-1 text-xs">
            <Row label="Per call" value={fmtUsd(run.cost_usd_per_call)} />
            <Row label="Per turn" value={fmtUsd(run.cost_per_turn_usd)} />
            <Row
              label="Per successful task"
              value={
                run.cost_per_successful_task_usd == null
                  ? "n/a"
                  : fmtUsd(run.cost_per_successful_task_usd)
              }
            />
          </dl>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-xs">
        {selected ? (
          <span className="text-muted-foreground">
            Shown in the analytics above.
          </span>
        ) : (
          <button
            onClick={onAnalyse}
            className="rounded-md border border-border bg-card px-2.5 py-1 font-medium transition-colors duration-150 hover:bg-hover"
          >
            Analyse this run
          </button>
        )}
        <Link
          href="/release"
          onClick={onAnalyse}
          className="text-primary hover:underline"
        >
          Release decision →
        </Link>
        <Link
          href="/failures"
          onClick={onAnalyse}
          className="text-primary hover:underline"
        >
          Failures →
        </Link>
        <Link
          href={`/runs/${encodeURIComponent(run.run_id)}`}
          className="text-muted-foreground hover:text-foreground"
        >
          Full run report →
        </Link>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tnum">{value}</dd>
    </div>
  );
}

function Fact({
  label,
  value,
  mono,
}: {
  label: string;
  value: string | null | undefined;
  mono?: boolean;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn("truncate", mono && "font-mono")}>{value ?? "–"}</dd>
    </div>
  );
}
