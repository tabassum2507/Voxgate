"use client";

import Link from "next/link";
import { Check, Download, Ear, Minus, X } from "lucide-react";
import { reportUrl } from "@/lib/api";
import { useWorkspace, useRunDetail } from "@/lib/workspace";
import { CHECK_NAME, downloadText, fmtDate, fmtMs, fmtNum, fmtPct, fmtUsd, versionName } from "@/lib/vg";
import { cn } from "@/lib/utils";
import type { Catalog, GateCard, GateStatus, ReleaseView, RunDetailX } from "@/lib/types";
import { LatencyStrip, ThresholdMeter } from "./charts";
import { Button, DecisionPill, ErrorBlock, LoadingBlock, NoRuns, PageHeader, Panel, Table, Td, Th } from "./ui";

export function Release() {
  const { runs, catalog, runId, error, loading } = useWorkspace();
  const detail = useRunDetail(runId);
  if (error) return <ErrorBlock message={error} />;
  if (loading || !runs || !catalog) return <LoadingBlock rows={6} />;
  if (!runs.length)
    return (
      <>
        <PageHeader title="Release" />
        <NoRuns />
      </>
    );
  const run = detail.data;
  return (
    <>
      <PageHeader
        title="Release"
        description={
          <>
            Four independent gates decide whether a prompt version can ship. Run-level thresholds live in{" "}
            <code className="font-mono text-xs">gate/thresholds.yaml</code>, per-call limits in{" "}
            <code className="font-mono text-xs">config.yaml</code>.
          </>
        }
      />
      {detail.error ? (
        <ErrorBlock message={detail.error} />
      ) : detail.loading || !run ? (
        <LoadingBlock rows={5} />
      ) : (
        <div className="space-y-3">
          <VerdictPanel run={run} catalog={catalog} />
          {run.release ? (
            <>
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                {run.release.gates.map((g) => (
                  <GateCardView key={g.id} gate={g} runId={run.run_id} />
                ))}
              </div>
              <HearingRow hearing={run.release.hearing} />
              <Panel title="Response delay per turn" meta={`${versionName(catalog, run.agent_version)} · config.yaml limits`}>
                <LatencyStrip run={run} catalog={catalog} height={240} />
              </Panel>
            </>
          ) : (
            <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-[13px] text-muted-foreground">
              This run has no scored calls, so no gate was checked.
            </p>
          )}
          <div className="grid gap-3 lg:grid-cols-3">
            <Rules catalog={catalog} className="lg:col-span-2" />
            <History />
          </div>
        </div>
      )}
    </>
  );
}

// -------------------------------------------------------------- verdict
const PANEL_TONE: Record<string, string> = {
  SHIP: "border-ship/40 bg-ship/[0.05]",
  REVIEW: "border-review/40 bg-review/[0.05]",
  BLOCK: "border-block/40 bg-block/[0.05]",
};
const WORD_TONE: Record<string, string> = { SHIP: "text-ship", REVIEW: "text-review", BLOCK: "text-block" };

function VerdictPanel({ run, catalog }: { run: RunDetailX; catalog: Catalog }) {
  const crit = Object.keys(run.critical_failures ?? {});
  const passRate = run.release?.pass_rate_check;
  return (
    <section className={cn("relative overflow-hidden rounded-xl border p-6 sm:p-7", PANEL_TONE[run.decision] ?? "border-border bg-card")}>
      <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <div className="text-xs uppercase tracking-[0.12em] text-muted-foreground">Release decision</div>
          <div className={cn("mt-1 text-[44px] font-semibold leading-none tracking-tight sm:text-[56px]", WORD_TONE[run.decision] ?? "text-foreground")}>
            {run.decision === "UNKNOWN" ? "NO RESULT" : run.decision}
          </div>
          {run.decision_label && run.decision_label !== run.decision && (
            <div className="mt-1 text-[13px] text-muted-foreground">{run.decision_label}</div>
          )}
          <div className="mt-3 text-[13px] text-muted-foreground">
            <span className="text-foreground">{versionName(catalog, run.agent_version)}</span> · {fmtDate(run.started_at, true)}
            <div className="mt-0.5 font-mono text-[10px] text-muted-foreground/70" title="Run ID">{run.run_id}</div>
          </div>
          <p className="mt-3 max-w-3xl text-[14px] leading-relaxed">{run.release?.explanation ?? "No release decision for this run yet."}</p>
        </div>
        <div className="flex shrink-0 flex-col gap-2 lg:items-end">
          <DownloadReport run={run} />
        </div>
      </div>
      <dl className="tnum mt-6 grid grid-cols-2 gap-4 border-t border-border/70 pt-4 text-[13px] sm:grid-cols-4">
        <Fig label="Pass rate" value={fmtPct(run.metrics.pass_rate)} sub={passRate ? `needs ≥ ${passRate.limit}%` : undefined} bad={passRate ? !passRate.passed : false} />
        <Fig label="Calls passed" value={`${run.metrics.passed_calls ?? "–"} / ${run.metrics.scored_calls}`} sub="scored calls" />
        <Fig label="Critical failures" value={String(crit.length)} sub={crit.length ? crit.join(", ") : "none"} bad={crit.length > 0} />
        <Fig
          label="Not scored"
          value={String(Object.keys(run.unscored_cases ?? {}).length)}
          sub={Object.keys(run.unscored_cases ?? {}).join(", ") || "none"}
        />
      </dl>
    </section>
  );
}

function DownloadReport({ run }: { run: RunDetailX }) {
  if (run.report_generated_at)
    return (
      <a
        href={reportUrl(run.run_id)}
        download={`voxgate-release-${run.run_id}.md`}
        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-xs font-medium transition-colors duration-150 hover:bg-hover"
      >
        <Download className="size-3.5" /> Download release report
      </a>
    );
  if (!run.report_markdown) return null;
  return (
    <Button onClick={() => downloadText(`voxgate-release-${run.run_id}.md`, run.report_markdown!)}>
      <Download className="size-3.5" /> Download release report
    </Button>
  );
}

function Fig({ label, value, sub, bad }: { label: string; value: string; sub?: string; bad?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("mt-0.5 text-[18px] font-medium", bad && "text-block")}>{value}</dd>
      {sub && <dd className="truncate text-xs text-muted-foreground">{sub}</dd>}
    </div>
  );
}

// ---------------------------------------------------------------- gates
const STATUS: Record<GateStatus, { label: string; tone: string; border: string }> = {
  pass: { label: "PASS", tone: "text-ship bg-ship/10 border-ship/25", border: "border-border" },
  fail: { label: "FAIL", tone: "text-review bg-review/10 border-review/25", border: "border-review/30" },
  block: { label: "BLOCK", tone: "text-block bg-block/10 border-block/25", border: "border-block/40" },
  not_scored: { label: "NOT SCORED", tone: "text-muted-foreground bg-secondary border-border", border: "border-border" },
};

function fmtMeasured(value: number | null, unit: string): string {
  if (value == null) return "–";
  if (unit === "ms") return fmtMs(value);
  if (unit === "usd") return fmtUsd(value);
  if (unit === "s") return `${value.toFixed(1)} s`;
  if (unit === "") return fmtNum(value, 1);
  return `${value} ${value === 1 ? unit.replace(/s$/, "") : unit}`;
}

function GateCardView({ gate, runId }: { gate: GateCard; runId: string }) {
  const s = STATUS[gate.status];
  return (
    <section className={cn("flex min-w-0 flex-col rounded-lg border bg-card", s.border)}>
      <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="text-[14px] font-medium">{gate.label} gate</h2>
        <span className={cn("rounded-full border px-2 py-px text-[11px] font-semibold tracking-wide", s.tone)}>{s.label}</span>
      </header>
      <div className="flex-1 space-y-4 px-4 py-3 text-[13px]">
        <div>
          <div className="mb-1 text-[11px] text-muted-foreground">Run threshold → measured</div>
          <ul className="space-y-1">
            {gate.run_checks.map((c) => (
              <li key={c.name}>
                <div className="flex items-start gap-2">
                  {c.passed ? <Check className="mt-0.5 size-3.5 shrink-0 text-ship" /> : <X className="mt-0.5 size-3.5 shrink-0 text-block" />}
                  <span className="min-w-0 flex-1">{c.label}</span>
                  <span className={cn("tnum shrink-0 font-medium", !c.passed && "text-block")}>{c.actual ?? "–"}</span>
                </div>
                <div className="pl-5">
                  <ThresholdMeter check={c} max={c.name === "latency_failures" ? gate.scored_calls : undefined} />
                </div>
              </li>
            ))}
          </ul>
        </div>
        <dl className="space-y-1">
          {gate.measured.map((m) => (
            <div key={m.label} className="flex justify-between gap-3 text-xs">
              <dt className="text-muted-foreground">{m.label}</dt>
              <dd className="tnum">{fmtMeasured(m.value, m.unit)}</dd>
            </div>
          ))}
        </dl>
        <div>
          <div className="mb-1 text-[11px] text-muted-foreground">Per-call limits (config.yaml)</div>
          <ul className="space-y-0.5 text-xs text-muted-foreground">
            {gate.call_rules.map((r) => <li key={r}>• {r}</li>)}
          </ul>
        </div>
      </div>
      <footer className="border-t border-border px-4 py-2.5 text-xs">
        <div className="mb-1 text-muted-foreground">
          <span className="tnum text-foreground">{gate.failing_cases.length}</span> of {gate.scored_calls} calls failing
        </div>
        {gate.failing_cases.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {gate.failing_cases.map((c) => (
              <Link
                key={c}
                href={`/runs/${encodeURIComponent(runId)}/calls/${c}`}
                className={cn(
                  "rounded border px-1 font-mono text-[11px] transition-colors duration-150 hover:bg-hover",
                  gate.critical_cases.includes(c) ? "border-block/40 text-block" : "border-border text-muted-foreground",
                )}
                title={gate.critical_cases.includes(c) ? "Critical failure (blocks the release)" : undefined}
              >
                {c}
              </Link>
            ))}
          </div>
        )}
      </footer>
    </section>
  );
}

function HearingRow({ hearing }: { hearing: ReleaseView["hearing"] }) {
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-dashed border-border px-4 py-3 text-[13px] md:flex-row md:items-center md:gap-6">
      <div className="flex items-center gap-2">
        <Ear className="size-4 text-muted-foreground" />
        <span className="font-medium">Hearing checks</span>
        <span className="rounded-full border border-border px-2 py-px text-[11px] text-muted-foreground">informational · does not decide the gate</span>
      </div>
      <dl className="tnum flex flex-wrap gap-x-6 gap-y-1 text-xs">
        <div><dt className="inline text-muted-foreground">Score </dt><dd className="inline">{fmtNum(hearing.score, 1)}</dd></div>
        <div><dt className="inline text-muted-foreground">Misheard numbers </dt><dd className="inline">{hearing.number_mishearings}</dd></div>
        <div><dt className="inline text-muted-foreground">Mean word error rate </dt><dd className="inline">{hearing.mean_wer == null ? "–" : fmtPct(hearing.mean_wer * 100, 1)}</dd></div>
        <div><dt className="inline text-muted-foreground">Calls with hearing issues </dt><dd className="inline">{hearing.failing_cases.length}</dd></div>
      </dl>
    </section>
  );
}

// ---------------------------------------------------------------- rules
function Rules({ catalog, className }: { catalog: Catalog; className?: string }) {
  const t = catalog.thresholds;
  return (
    <Panel title="How the decision is made" meta={<code className="font-mono">gate/thresholds.yaml</code>} className={className}>
      <ol className="space-y-2 text-[13px]">
        <li className="flex gap-3">
          <DecisionPill decision="INCOMPLETE" />
          <span className="text-muted-foreground">
            more than {Math.round(t.incomplete.max_unscored_share * 100)}% of calls not scored, or the run is not comparable
            (over {Math.round(t.integrity.max_fallback_turn_share * 100)}% fallback-model turns, runner errors, or cut replies)
          </span>
        </li>
        <li className="flex gap-3">
          <DecisionPill decision="BLOCK" />
          <span className="text-muted-foreground">
            any critical failure: a failed {t.critical.categories.map((c) => CHECK_NAME[c] ?? c).join(" / ")} check in any case, or a{" "}
            {t.critical.severities.join(" / ")} case failing the check it tests
          </span>
        </li>
        <li className="flex gap-3">
          <DecisionPill decision="SHIP" />
          <span className="text-muted-foreground">
            pass rate ≥ {t.thresholds.min_pass_rate}%, every gate meets its threshold, and no category {t.thresholds.regression_pct}%+
            worse than the baseline
          </span>
        </li>
        <li className="flex gap-3">
          <DecisionPill decision="REVIEW" />
          <span className="text-muted-foreground">otherwise</span>
        </li>
      </ol>
    </Panel>
  );
}

function History() {
  const { runs, catalog, runId, setRunId } = useWorkspace();
  return (
    <Panel title="Verdict history" bodyClassName="p-0">
      <Table className="rounded-none border-0">
        <thead>
          <tr>
            <Th>Run</Th>
            <Th className="text-right">Pass</Th>
            <Th>Verdict</Th>
          </tr>
        </thead>
        <tbody>
          {(runs ?? []).map((r) => (
            <tr
              key={r.run_id}
              onClick={() => setRunId(r.run_id)}
              className={cn("cursor-pointer transition-colors duration-150 hover:bg-hover", r.run_id === runId && "bg-secondary")}
            >
              <Td>
                <div className="truncate" title={`Run ID: ${r.run_id}`}>{versionName(catalog, r.agent_version)}</div>
                <div className="text-xs text-muted-foreground">{fmtDate(r.date, true)}</div>
              </Td>
              <Td className="tnum text-right">{r.scored_calls ? fmtPct(r.pass_rate) : <Minus className="ml-auto size-3 text-muted-foreground" />}</Td>
              <Td><DecisionPill decision={r.decision} /></Td>
            </tr>
          ))}
        </tbody>
      </Table>
    </Panel>
  );
}
