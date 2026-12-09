"use client";

import Link from "next/link";
import { Check, Download, Minus, X } from "lucide-react";
import { useWorkspace, useRunDetail } from "@/lib/workspace";
import { CHECK_NAME, downloadText, fmtDate, fmtPct, versionName } from "@/lib/vg";
import { cn } from "@/lib/utils";
import type { Catalog, RunDetailX } from "@/lib/types";
import { Button, DecisionDot, DecisionPill, ErrorBlock, LoadingBlock, NoRuns, PageHeader, Panel, SeverityPill, Table, Td, Th } from "./ui";

export function Release() {
  const { runs, catalog, runId, error, loading } = useWorkspace();
  const detail = useRunDetail(runId);
  if (error) return <ErrorBlock message={error} />;
  if (loading || !runs || !catalog) return <LoadingBlock rows={6} />;
  if (!runs.length)
    return (
      <>
        <PageHeader title="Release readiness" />
        <NoRuns />
      </>
    );
  const run = detail.data;
  return (
    <>
      <PageHeader
        title="Release readiness"
        description={
          <>
            Any critical failure blocks the release. If every threshold is met it ships; otherwise a person reviews it.
            Thresholds live in <code className="font-mono text-xs">gate/thresholds.yaml</code>.
          </>
        }
        actions={
          run?.report_markdown && (
            <Button onClick={() => downloadText(`voxgate-release-${run.run_id}.md`, run.report_markdown!)}>
              <Download className="size-3.5" /> Export report (.md)
            </Button>
          )
        }
      />
      {detail.error ? (
        <ErrorBlock message={detail.error} />
      ) : detail.loading || !run ? (
        <LoadingBlock rows={5} />
      ) : (
        <div className="grid gap-3 lg:grid-cols-3">
          <div className="space-y-3 lg:col-span-2">
            <VerdictCard run={run} catalog={catalog} />
            <ThresholdTable run={run} />
            <Rules catalog={catalog} />
          </div>
          <History />
        </div>
      )}
    </>
  );
}

function explanation(run: RunDetailX): string {
  const crit = Object.keys(run.critical_failures ?? {});
  const missed = (run.thresholds ?? []).filter((t) => !t.passed).length;
  switch (run.decision) {
    case "SHIP":
      return "No critical failures and every threshold is met.";
    case "BLOCK":
      return `${crit.length} call${crit.length === 1 ? "" : "s"} failed critically, so this version must not be released.${missed ? ` ${missed} threshold${missed === 1 ? " is" : "s are"} also missed.` : ""}`;
    case "REVIEW":
      return `No critical failures, but ${missed} threshold${missed === 1 ? " is" : "s are"} missed, so a person should review the calls before release.`;
    case "INCOMPLETE":
      return "This run can't be decided yet: see the reasons below.";
    default:
      return "No release decision for this run yet.";
  }
}

function VerdictCard({ run, catalog }: { run: RunDetailX; catalog: Catalog }) {
  const crit = run.critical_failures ?? {};
  const incomplete = run.reasons.filter((r) => r.severity === "INCOMPLETE");
  const tone = run.decision === "SHIP" ? "border-ship/30" : run.decision === "REVIEW" ? "border-review/30" : run.decision === "BLOCK" ? "border-block/30" : "border-border";
  return (
    <section className={cn("rounded-lg border bg-card p-5", tone)}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex items-center gap-2.5 text-[26px] font-medium tracking-tight">
          <DecisionDot decision={run.decision} className="size-2.5" />
          {run.decision === "UNKNOWN" ? "No result" : run.decision}
        </span>
        <span className="text-[13px] text-muted-foreground">
          {versionName(catalog, run.agent_version)} · {fmtDate(run.started_at, true)}
        </span>
      </div>
      <p className="mt-2 max-w-2xl text-[14px]">{explanation(run)}</p>
      <dl className="tnum mt-4 flex flex-wrap gap-x-8 gap-y-2 text-[13px]">
        <div><dt className="text-xs text-muted-foreground">Pass rate</dt><dd className="font-medium">{fmtPct(run.metrics.pass_rate)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Calls passed</dt><dd className="font-medium">{run.metrics.passed_calls ?? "–"} / {run.metrics.scored_calls}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Critical failures</dt><dd className={cn("font-medium", Object.keys(crit).length && "text-block")}>{Object.keys(crit).length}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Not scored</dt><dd className="font-medium">{Object.keys(run.unscored_cases ?? {}).length}</dd></div>
      </dl>

      {Object.keys(crit).length > 0 && (
        <div className="mt-5">
          <h3 className="mb-1.5 text-xs text-muted-foreground">Blocked by</h3>
          <ul className="divide-y divide-border rounded-md border border-border">
            {Object.entries(crit).map(([caseId, checks]) => {
              const call = run.calls.find((c) => c.case_id === caseId);
              return (
                <li key={caseId} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-[13px]">
                  <Link href={`/runs/${encodeURIComponent(run.run_id)}/calls/${caseId}`} className="font-mono text-xs hover:text-primary">{caseId}</Link>
                  <span className="min-w-0 flex-1 truncate">{call?.title}</span>
                  <SeverityPill severity={run.case_severity?.[caseId] ?? call?.severity} />
                  <span className="text-xs text-block">fails {checks.map((c) => CHECK_NAME[c] ?? c).join(", ")}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {incomplete.length > 0 && (
        <ul className="mt-4 space-y-1 text-[13px] text-muted-foreground">
          {incomplete.map((r) => <li key={r.reason}>• {r.reason}</li>)}
        </ul>
      )}
    </section>
  );
}

function ThresholdTable({ run }: { run: RunDetailX }) {
  const checks = run.thresholds ?? [];
  return (
    <Panel title="Thresholds" meta="all met → SHIP" bodyClassName="p-0">
      {checks.length === 0 ? (
        <p className="p-4 text-[13px] text-muted-foreground">No scored calls, so no thresholds were checked.</p>
      ) : (
        <table className="w-full text-[13px]">
          <tbody className="[&_tr+tr]:border-t [&_tr+tr]:border-border">
            {checks.map((c) => (
              <tr key={c.name}>
                <td className="w-8 py-2 pl-4">
                  {c.passed ? <Check className="size-3.5 text-ship" /> : <X className="size-3.5 text-review" />}
                </td>
                <td className="py-2 pr-3">{c.label}</td>
                <td className="tnum py-2 pr-4 text-right font-medium">{c.actual ?? "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

function Rules({ catalog }: { catalog: Catalog }) {
  const t = catalog.thresholds;
  return (
    <Panel title="Gate rules" meta={<code className="font-mono">gate/thresholds.yaml</code>}>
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
            pass rate ≥ {t.thresholds.min_pass_rate}%,{" "}
            {Object.entries(t.thresholds.min_scores).map(([k, v]) => `${CHECK_NAME[k] ?? k} ≥ ${v}`).join(", ")}, median delay ≤{" "}
            {t.thresholds.max_median_delay_ms} ms, at most {t.thresholds.max_latency_failure_cases} latency failures, and no category{" "}
            {t.thresholds.regression_pct}%+ worse than the baseline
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
                <div className="truncate">{versionName(catalog, r.agent_version)}</div>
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
