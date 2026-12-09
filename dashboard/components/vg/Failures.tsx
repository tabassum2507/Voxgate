"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { api } from "@/lib/api";
import { useData } from "@/lib/useData";
import { useRunDetail, useWorkspace } from "@/lib/workspace";
import { CHECK_NAME, FAILURE_CATEGORY_LABEL, SEVERITY_LABEL, failureCategory, fmtMs, versionName } from "@/lib/vg";
import { cn } from "@/lib/utils";
import type { CallSummaryX, Severity } from "@/lib/types";
import { Drawer, EmptyState, ErrorBlock, LoadingBlock, NoRuns, PageHeader, Select, SeverityPill, Table, Tag, Td, Th, rowHover } from "./ui";

const SEVERITIES: Severity[] = ["critical", "major", "minor"];

export function Failures() {
  const { runs, catalog, runId, error, loading } = useWorkspace();
  const detail = useRunDetail(runId);
  const [category, setCategory] = useState("all");
  const [check, setCheck] = useState("all");
  const [severity, setSeverity] = useState("all");
  const [open, setOpen] = useState<string | null>(null);

  const failed = useMemo(
    () => (detail.data?.calls ?? []).filter((c) => c.failure_severity).sort(bySeverity),
    [detail.data],
  );
  const groups = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const c of failed) counts[failureCategory(c)] = (counts[failureCategory(c)] ?? 0) + 1;
    return Object.entries(counts).sort((a, b) => b[1] - a[1]);
  }, [failed]);
  const shown = failed.filter(
    (c) =>
      (category === "all" || failureCategory(c) === category) &&
      (check === "all" || c.failed_checks?.includes(check)) &&
      (severity === "all" || c.failure_severity === severity),
  );

  if (error) return <ErrorBlock message={error} />;
  if (loading || !runs || !catalog) return <LoadingBlock rows={6} />;
  if (!runs.length)
    return (
      <>
        <PageHeader title="Failure analysis" />
        <NoRuns />
      </>
    );
  const run = runs.find((r) => r.run_id === runId);
  const checks = [...new Set(failed.flatMap((c) => c.failed_checks ?? []))].sort();

  return (
    <>
      <PageHeader
        title="Failure analysis"
        description={
          <>
            Failed calls in <span className="text-foreground">{versionName(catalog, run?.agent_version)}</span> ({runId}). Root
            causes and fixes were written by the judge when the run was evaluated; this page only reads them.
          </>
        }
      />
      {detail.error ? (
        <ErrorBlock message={detail.error} />
      ) : detail.loading || !detail.data ? (
        <LoadingBlock rows={6} />
      ) : failed.length === 0 ? (
        <EmptyState title={detail.data.metrics.scored_calls ? "No failed calls in this run" : "This run is not scored yet"}>
          {detail.data.metrics.scored_calls ? "Every scored call passed." : <>Run <code className="font-mono text-xs">npm run eval</code> to score it.</>}
        </EmptyState>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap gap-2">
            {groups.map(([cat, n]) => (
              <button
                key={cat}
                onClick={() => setCategory(category === cat ? "all" : cat)}
                className={cn(
                  "inline-flex items-center gap-2 rounded-md border px-2.5 py-1 text-[13px] transition-colors duration-150",
                  category === cat ? "border-primary/50 bg-primary/10" : "border-border bg-card hover:bg-hover",
                )}
              >
                {FAILURE_CATEGORY_LABEL[cat] ?? cat}
                <span className="tnum text-muted-foreground">{n}</span>
              </button>
            ))}
          </div>

          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Select
              label="Failure category"
              value={category}
              onChange={setCategory}
              options={[{ value: "all", label: "All categories" }, ...groups.map(([c]) => ({ value: c, label: FAILURE_CATEGORY_LABEL[c] ?? c }))]}
            />
            <Select
              label="Failed check"
              value={check}
              onChange={setCheck}
              options={[{ value: "all", label: "All checks" }, ...checks.map((c) => ({ value: c, label: CHECK_NAME[c] ?? c }))]}
            />
            <Select
              label="Severity"
              value={severity}
              onChange={setSeverity}
              options={[{ value: "all", label: "All severities" }, ...SEVERITIES.map((s) => ({ value: s, label: SEVERITY_LABEL[s] }))]}
            />
            <span className="ml-auto text-xs text-muted-foreground">
              {shown.length} of {failed.length} failed · {detail.data.metrics.scored_calls} scored
            </span>
          </div>

          <Table>
            <thead>
              <tr>
                <Th>Case</Th>
                <Th>Severity</Th>
                <Th>Category</Th>
                <Th>Failed checks</Th>
                <Th className="hidden lg:table-cell">Root cause</Th>
              </tr>
            </thead>
            <tbody>
              {shown.map((c) => (
                <tr key={c.case_id} className={rowHover} onClick={() => setOpen(c.case_id)}>
                  <Td className="max-w-[260px]">
                    <div className="flex items-baseline gap-2">
                      <span className="font-mono text-xs text-muted-foreground">{c.case_id}</span>
                      <span className="truncate">{c.title}</span>
                    </div>
                  </Td>
                  <Td><SeverityPill severity={c.failure_severity} /></Td>
                  <Td className="whitespace-nowrap">{FAILURE_CATEGORY_LABEL[failureCategory(c)] ?? failureCategory(c)}</Td>
                  <Td>
                    <span className="flex flex-wrap gap-1">
                      {(c.failed_checks?.length ? c.failed_checks : ["judge"]).map((k) => <Tag key={k}>{CHECK_NAME[k] ?? k}</Tag>)}
                    </span>
                  </Td>
                  <Td className="hidden max-w-[360px] truncate text-muted-foreground lg:table-cell">{c.diagnosis?.root_cause || c.reasons?.[0] || "–"}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </>
      )}

      <Drawer
        open={!!open && !!runId}
        onClose={() => setOpen(null)}
        title={open ? `${open} · ${failed.find((c) => c.case_id === open)?.title ?? ""}` : ""}
        subtitle={versionName(catalog, run?.agent_version)}
        width="max-w-3xl"
      >
        {open && runId && <FailureDetail runId={runId} summary={failed.find((c) => c.case_id === open)} />}
      </Drawer>
    </>
  );
}

function bySeverity(a: CallSummaryX, b: CallSummaryX): number {
  const o: Record<string, number> = { critical: 0, major: 1, minor: 2 };
  return (o[a.failure_severity ?? "minor"] ?? 3) - (o[b.failure_severity ?? "minor"] ?? 3) || a.case_id.localeCompare(b.case_id);
}

function FailureDetail({ runId, summary }: { runId: string; summary?: CallSummaryX }) {
  const caseId = summary?.case_id ?? "";
  const { data: call, error, loading } = useData(`${runId}/${caseId}`, () => api.call(runId, caseId));
  if (error) return <p className="text-[13px] text-block">{error}</p>;
  if (loading || !call) return <LoadingBlock rows={6} />;
  const dx = call.diagnosis;
  const turnNo = dx?.failing_turn ?? null;
  const failingTurn = call.turns.find((t) => t.turn === turnNo);
  const cat = summary ? failureCategory(summary) : "undiagnosed";

  return (
    <div className="space-y-5 text-[13px]">
      <div className="flex flex-wrap items-center gap-2">
        <SeverityPill severity={summary?.failure_severity} />
        <Tag>{FAILURE_CATEGORY_LABEL[cat] ?? cat}</Tag>
        {(summary?.failed_checks ?? []).map((k) => <Tag key={k}>fails {CHECK_NAME[k] ?? k}</Tag>)}
        <Link
          href={`/runs/${encodeURIComponent(runId)}/calls/${caseId}`}
          className="ml-auto inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          Full call, audio and rubric <ArrowUpRight className="size-3" />
        </Link>
      </div>

      {dx ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Note label="Root cause">{dx.root_cause || "–"}</Note>
          <Note label="Suggested fix" accent>{dx.suggested_fix || "–"}</Note>
        </div>
      ) : (
        <p className="rounded-md border border-dashed border-border px-3 py-2 text-muted-foreground">
          No judge diagnosis saved for this call yet (judged before diagnoses were added). Run <code className="font-mono text-xs">npm run eval</code>.
        </p>
      )}

      {dx && turnNo != null && (
        <div>
          <h3 className="mb-1.5 text-xs text-muted-foreground">Turn {turnNo}: expected vs actual</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <Note label="Expected">{dx.expected_response || "–"}</Note>
            <Note label="Actual (Priya said)" warn>{failingTurn?.reply_text ?? "–"}</Note>
          </div>
        </div>
      )}

      {(summary?.reasons?.length ?? 0) > 0 && (
        <div>
          <h3 className="mb-1.5 text-xs text-muted-foreground">Judge findings</h3>
          <ul className="space-y-1 text-muted-foreground">
            {summary!.reasons!.slice(0, 6).map((r) => <li key={r}>• {r}</li>)}
          </ul>
        </div>
      )}

      <div>
        <h3 className="mb-1.5 text-xs text-muted-foreground">Transcript</h3>
        <ol className="space-y-1.5">
          {call.turns.map((t) => (
            <li
              key={t.turn}
              className={cn("rounded-md border px-3 py-2", t.turn === turnNo ? "border-block/40 bg-block/5" : "border-border")}
            >
              <div className="mb-1 flex items-center gap-2 text-[11px] text-muted-foreground">
                <span className="tnum">Turn {t.turn}</span>
                {t.turn === turnNo && <span className="font-medium text-block">failing turn</span>}
                <span className="tnum ml-auto">{t.turn > 0 ? `reply after ${fmtMs(t.response_delay_ms)}` : "greeting"}</span>
              </div>
              {t.turn > 0 && (
                <p>
                  <span className="text-muted-foreground">Caller: </span>
                  {t.heard_text}
                  {t.caller_script && t.caller_script !== t.heard_text && (
                    <span className="block text-xs text-muted-foreground">actually said: {t.caller_script}</span>
                  )}
                </p>
              )}
              <p className="mt-0.5">
                <span className="text-muted-foreground">Priya: </span>
                {t.reply_text}
              </p>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

function Note({ label, children, accent, warn }: { label: string; children: React.ReactNode; accent?: boolean; warn?: boolean }) {
  return (
    <div className={cn("rounded-md border px-3 py-2.5", accent ? "border-primary/30 bg-primary/5" : warn ? "border-block/30 bg-block/5" : "border-border bg-card")}>
      <div className="mb-1 text-[11px] text-muted-foreground">{label}</div>
      <div>{children}</div>
    </div>
  );
}
