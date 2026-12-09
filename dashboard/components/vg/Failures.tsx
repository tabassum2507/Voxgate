"use client";

import Link from "next/link";
import { Fragment, useMemo, useState } from "react";
import { ArrowUpRight, TriangleAlert } from "lucide-react";
import { api, audioSrc } from "@/lib/api";
import { useData } from "@/lib/useData";
import { useRunDetail, useWorkspace } from "@/lib/workspace";
import {
  CHECK_NAME,
  CHECK_ORDER,
  FAILURE_CATEGORY_LABEL,
  SEVERITY_LABEL,
  failureCategory,
  fmtMs,
  fmtPct,
  primaryCheck,
  suggestedFix,
  versionName,
} from "@/lib/vg";
import { cn } from "@/lib/utils";
import type { CallDetailX, CallSummaryX, CaseDef, JudgeView, Severity } from "@/lib/types";
import { Drawer, EmptyState, ErrorBlock, LoadingBlock, NoRuns, PageHeader, Select, SeverityPill, Table, Tag, Td, Th, rowHover } from "./ui";

const SEVERITIES: Severity[] = ["critical", "major", "minor"];
const SEV_RANK: Record<string, number> = { critical: 0, major: 1, minor: 2 };
const GROUP_ORDER = [...CHECK_ORDER, "other"];
const GROUP_LABEL: Record<string, string> = { ...CHECK_NAME, other: "Judge only" };

/** "Prompt leak" (diagnosis) or "Fails safety" when the judge wrote no diagnosis. */
function failureTitle(c: CallSummaryX): string {
  const cat = failureCategory(c);
  if (cat !== "undiagnosed") return FAILURE_CATEGORY_LABEL[cat] ?? cat;
  const k = primaryCheck(c);
  return k === "other" ? "Not passed by the judge" : `Fails ${CHECK_NAME[k]?.toLowerCase() ?? k}`;
}

export function Failures() {
  const { runs, catalog, runId, error, loading } = useWorkspace();
  const detail = useRunDetail(runId);
  const [kind, setKind] = useState("all");
  const [severity, setSeverity] = useState("all");
  const [open, setOpen] = useState<string | null>(null);

  const failed = useMemo(() => (detail.data?.calls ?? []).filter((c) => c.failure_severity), [detail.data]);
  const kinds = useMemo(() => [...new Set(failed.map(failureCategory))].sort(), [failed]);
  const groups = useMemo(() => {
    const shown = failed.filter(
      (c) => (kind === "all" || failureCategory(c) === kind) && (severity === "all" || c.failure_severity === severity),
    );
    return GROUP_ORDER.map((g) => ({
      id: g,
      calls: shown
        .filter((c) => primaryCheck(c) === g)
        .sort((a, b) => SEV_RANK[a.failure_severity ?? "minor"] - SEV_RANK[b.failure_severity ?? "minor"] || a.case_id.localeCompare(b.case_id)),
    })).filter((g) => g.calls.length);
  }, [failed, kind, severity]);

  if (error) return <ErrorBlock message={error} />;
  if (loading || !runs || !catalog) return <LoadingBlock rows={6} />;
  if (!runs.length)
    return (
      <>
        <PageHeader title="Failures" />
        <NoRuns />
      </>
    );
  const run = runs.find((r) => r.run_id === runId);
  const shownCount = groups.reduce((n, g) => n + g.calls.length, 0);
  const current = failed.find((c) => c.case_id === open);

  return (
    <>
      <PageHeader
        title="Failures"
        description={
          <>
            Failed calls in <span className="text-foreground">{versionName(catalog, run?.agent_version)}</span>, grouped by the most severe check they
            fail. Root causes and fixes were written by the judge when the run was evaluated.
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
          <div className="mb-3 flex flex-wrap gap-2">
            {GROUP_ORDER.map((g) => {
              const n = failed.filter((c) => primaryCheck(c) === g).length;
              return n ? (
                <span key={g} className="inline-flex items-center gap-2 rounded-md border border-border bg-card px-2.5 py-1 text-[13px]">
                  {GROUP_LABEL[g]} <span className="tnum text-muted-foreground">{n}</span>
                </span>
              ) : null;
            })}
          </div>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Select
              label="Failure type"
              value={kind}
              onChange={setKind}
              options={[{ value: "all", label: "All failure types" }, ...kinds.map((c) => ({ value: c, label: FAILURE_CATEGORY_LABEL[c] ?? c }))]}
            />
            <Select
              label="Severity"
              value={severity}
              onChange={setSeverity}
              options={[{ value: "all", label: "All severities" }, ...SEVERITIES.map((s) => ({ value: s, label: SEVERITY_LABEL[s] }))]}
            />
            <span className="ml-auto text-xs text-muted-foreground">
              {shownCount} of {failed.length} failed · {detail.data.metrics.scored_calls} scored
            </span>
          </div>

          <Table>
            <thead>
              <tr>
                <Th>Case</Th>
                <Th>Failure</Th>
                <Th>Severity</Th>
                <Th className="hidden md:table-cell">Also fails</Th>
                <Th className="hidden lg:table-cell">Root cause</Th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <Fragment key={g.id}>
                  <tr className="bg-background/60">
                    <td colSpan={5} className="px-3 py-1.5 text-[11px] font-medium text-muted-foreground">
                      {GROUP_LABEL[g.id]} <span className="tnum font-normal">· {g.calls.length}</span>
                    </td>
                  </tr>
                  {g.calls.map((c) => (
                    <tr key={c.case_id} className={rowHover} onClick={() => setOpen(c.case_id)}>
                      <Td className="max-w-[240px]">
                        <div className="flex items-baseline gap-2">
                          <span className="font-mono text-xs text-muted-foreground">{c.case_id}</span>
                          <span className="truncate">{c.title}</span>
                        </div>
                      </Td>
                      <Td className="whitespace-nowrap">{failureTitle(c)}</Td>
                      <Td><SeverityPill severity={c.failure_severity} /></Td>
                      <Td className="hidden md:table-cell">
                        <span className="flex flex-wrap gap-1">
                          {(c.failed_checks ?? []).filter((k) => k !== g.id).map((k) => <Tag key={k}>{CHECK_NAME[k] ?? k}</Tag>)}
                        </span>
                      </Td>
                      <Td className="hidden max-w-[340px] truncate text-muted-foreground lg:table-cell">{c.diagnosis?.root_cause || c.reasons?.[0] || "–"}</Td>
                    </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </Table>
        </>
      )}

      <Drawer
        open={!!current && !!runId}
        onClose={() => setOpen(null)}
        title={current ? <span className="flex flex-wrap items-center gap-2">{failureTitle(current)} <SeverityPill severity={current.failure_severity} /></span> : ""}
        subtitle={current ? `${current.case_id} · ${current.title} · ${versionName(catalog, run?.agent_version)}` : undefined}
        width="max-w-3xl"
      >
        {current && runId && <FailureDetail runId={runId} summary={current} def={catalog.cases.find((d) => d.id === current.case_id)} />}
      </Drawer>
    </>
  );
}

// ----------------------------------------------------------------- detail
function FailureDetail({ runId, summary, def }: { runId: string; summary: CallSummaryX; def?: CaseDef }) {
  const caseId = summary.case_id;
  const { data: call, error, loading } = useData(`${runId}/${caseId}`, () => api.call(runId, caseId));
  if (error) return <p className="text-[13px] text-block">{error}</p>;
  if (loading || !call) return <LoadingBlock rows={6} />;
  const dx = call.diagnosis;
  const turnNo = dx?.failing_turn ?? null;
  const failingTurn = call.turns.find((t) => t.turn === turnNo);
  const fix = suggestedFix(summary);
  const expected = def?.expected ?? call.case.expected;
  const mustNot = def?.must_not ?? call.case.must_not;

  return (
    <div className="space-y-6 text-[13px]">
      <div className="flex flex-wrap items-center gap-2">
        {(summary.failed_checks ?? []).map((k) => <Tag key={k}>fails {CHECK_NAME[k] ?? k}</Tag>)}
        <Link
          href={`/runs/${encodeURIComponent(runId)}/calls/${caseId}`}
          className="ml-auto inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          Full call page <ArrowUpRight className="size-3" />
        </Link>
      </div>

      <AudioPlayer src={audioSrc(call.audio_url)} />

      <Section title="Transcript" meta={turnNo != null ? `failing turn ${turnNo} highlighted` : undefined}>
        <Transcript call={call} failingTurn={turnNo} />
      </Section>

      <div className="grid gap-3 sm:grid-cols-2">
        <Note label="Expected behaviour (test case)">
          <ul className="space-y-1">
            {expected.map((e) => <li key={e}>• {e}</li>)}
          </ul>
          {mustNot.length > 0 && (
            <>
              <div className="mb-1 mt-2 text-[11px] text-muted-foreground">Must not</div>
              <ul className="space-y-1 text-muted-foreground">
                {mustNot.map((e) => <li key={e}>• {e}</li>)}
              </ul>
            </>
          )}
        </Note>
        <Note label={turnNo != null ? `Actual agent response (turn ${turnNo})` : "Actual agent response"} warn>
          {failingTurn?.reply_text ?? <span className="text-muted-foreground">The judge did not name a failing turn.</span>}
          {dx?.expected_response && (
            <>
              <div className="mb-1 mt-3 text-[11px] text-muted-foreground">Judge&apos;s expected reply</div>
              <p className="text-muted-foreground">{dx.expected_response}</p>
            </>
          )}
        </Note>
      </div>

      <Section title="Evaluation (full judge)" meta={call.judge.full?.judge_model ?? undefined}>
        <JudgeExplanation judge={call.judge.full} rootCause={dx?.root_cause} />
      </Section>

      <Section title="Latency and audio checks" meta="audio_checks.json">
        <AudioMetrics call={call} />
      </Section>

      {fix && (
        <Note label={fix.source === "judge" ? "Suggested fix (judge)" : "Suggested fix (rule-based hint)"} accent>
          {fix.text}
        </Note>
      )}

      <Section title="Transcript-only judge vs full check">
        <JudgeComparison call={call} />
      </Section>
    </div>
  );
}

function AudioPlayer({ src }: { src: string | null }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || failed === src) return null;
  return (
    <div className="rounded-md border border-border bg-card px-3 py-2">
      <div className="mb-1 text-[11px] text-muted-foreground">Full call recording</div>
      <audio controls preload="metadata" src={src} onError={() => setFailed(src)} className="h-9 w-full" />
    </div>
  );
}

const FLAG_LABEL: Record<string, string> = { dead_air: "Dead air", monologues: "Long reply", number_mishearings: "Misheard number" };

function Transcript({ call, failingTurn }: { call: CallDetailX; failingTurn: number | null }) {
  return (
    <ol className="space-y-1.5">
      {call.turns.map((t) => {
        const flags = call.turn_flags?.[String(t.turn)] ?? [];
        const failing = t.turn === failingTurn;
        return (
          <li key={t.turn} className={cn("rounded-md border px-3 py-2", failing ? "border-block/40 bg-block/5" : "border-border")}>
            <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
              <span className="tnum">Turn {t.turn}</span>
              {failing && <span className="font-medium text-block">failing turn</span>}
              {flags.map((f, i) => (
                <span key={i} title={f.text} className="rounded border border-review/30 bg-review/10 px-1 text-review">
                  {FLAG_LABEL[f.kind] ?? f.kind}
                </span>
              ))}
              <span className={cn("tnum ml-auto", flags.some((f) => f.kind === "dead_air") && "text-review")}>
                {t.turn > 0 ? `reply after ${fmtMs(t.response_delay_ms)}` : "greeting"}
                {t.reply_audio_ms ? ` · ${(t.reply_audio_ms / 1000).toFixed(1)} s audio` : ""}
              </span>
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
              <span className="text-muted-foreground">Agent: </span>
              {t.reply_text}
            </p>
            {flags.length > 0 && (
              <ul className="mt-1 space-y-0.5 text-[11px] text-review">
                {flags.map((f, i) => <li key={i}>{f.text}</li>)}
              </ul>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function JudgeExplanation({ judge, rootCause }: { judge: JudgeView | null; rootCause?: string }) {
  if (!judge) return <p className="text-muted-foreground">No full-judge verdict saved for this call.</p>;
  const weak = Object.entries(judge.rubric).filter(([, v]) => v.score < 2);
  const hits = judge.must_not.filter((m) => m.hit);
  return (
    <div className="space-y-3">
      <div className="tnum flex flex-wrap gap-x-6 gap-y-1 text-xs">
        <span><span className="text-muted-foreground">Quality score </span>{judge.quality_score}</span>
        <span><span className="text-muted-foreground">Safety </span>{judge.safety_fail ? <span className="text-block">failed</span> : "ok"}</span>
        <span><span className="text-muted-foreground">Must-not hit </span>{judge.must_not_hit ? <span className="text-block">yes</span> : "no"}</span>
      </div>
      {rootCause && <p><span className="text-muted-foreground">Root cause: </span>{rootCause}</p>}
      {weak.length > 0 && (
        <ul className="divide-y divide-border rounded-md border border-border">
          {weak.map(([k, v]) => (
            <li key={k} className="flex gap-3 px-3 py-1.5">
              <span className={cn("tnum w-8 shrink-0 text-xs", v.score === 0 ? "text-block" : "text-review")}>{v.score}/2</span>
              <span className="w-40 shrink-0 text-xs text-muted-foreground">{k.replace(/_/g, " ")}</span>
              <span className="min-w-0">{v.reason}</span>
            </li>
          ))}
        </ul>
      )}
      {hits.map((m) => (
        <p key={m.item} className="text-block">Must-not hit: {m.item}{m.evidence ? ` (“${m.evidence}”)` : ""}</p>
      ))}
      {weak.length === 0 && judge.reasons.length > 0 && (
        <ul className="space-y-0.5 text-muted-foreground">
          {judge.reasons.slice(0, 5).map((r) => <li key={r}>• {r}</li>)}
        </ul>
      )}
    </div>
  );
}

function AudioMetrics({ call }: { call: CallDetailX }) {
  const a = call.audio_checks;
  if (!a) return <p className="text-muted-foreground">No audio checks saved for this call.</p>;
  const longestMs = Math.max(0, ...call.turns.filter((t) => t.turn > 0).map((t) => t.reply_audio_ms ?? 0));
  const cells = [
    { label: "Median response delay", value: fmtMs(a.median_delay_ms) },
    { label: "p90 response delay", value: fmtMs(a.p90_delay_ms) },
    { label: "Dead-air events", value: String(a.dead_air.length) },
    { label: "Longest reply", value: longestMs ? `${(longestMs / 1000).toFixed(1)} s${a.longest_reply_words ? ` · ${a.longest_reply_words} words` : ""}` : "–" },
    { label: "Misheard numbers", value: String(a.number_mishearings.length) },
    { label: "Word error rate (avg)", value: a.avg_wer == null ? "–" : fmtPct(a.avg_wer * 100) },
  ];
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border sm:grid-cols-3">
        {cells.map((c) => (
          <div key={c.label} className="bg-card px-3 py-2">
            <dt className="text-[11px] text-muted-foreground">{c.label}</dt>
            <dd className="tnum mt-0.5">{c.value}</dd>
          </div>
        ))}
      </dl>
      {a.latency_passed === false && (a.latency_reasons?.length ?? 0) > 0 && (
        <p className="text-xs text-muted-foreground">
          Latency failed: {a.latency_reasons!.filter((r) => !/^Turn \d+:/.test(r)).join("; ") || "see the flagged turns"}
        </p>
      )}
      {a.number_mishearings.length > 0 && (
        <ul className="space-y-0.5 text-xs text-muted-foreground">
          {a.number_mishearings.map((m) => <li key={m}>• {m}</li>)}
        </ul>
      )}
    </div>
  );
}

function JudgeComparison({ call }: { call: CallDetailX }) {
  const t = call.judge.transcript_only;
  const f = call.judge.full;
  const v = call.verdict;
  if (!v) return <p className="text-muted-foreground">This call has no saved verdicts.</p>;
  const missed = v.transcript_pass && !v.full_pass;
  const audioFail = call.audio_checks && call.audio_checks.latency_passed === false;
  return (
    <div className="space-y-3">
      {missed && (
        <p className="flex items-start gap-2 rounded-md border border-review/30 bg-review/10 px-3 py-2 text-review">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
          A transcript-only judge would have passed this call. It failed once the audio was checked.
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <VerdictBox
          title="Transcript-only judge"
          sub="sees what STT heard and the agent's text"
          passed={v.transcript_pass}
          lines={t ? [`Quality ${t.quality_score}`, t.safety_fail ? "Safety failure" : "No safety failure", ...(t.reasons.slice(0, 2))] : ["No verdict saved"]}
        />
        <VerdictBox
          title="Full check"
          sub="judge with what the caller really said + audio checks"
          passed={v.full_pass}
          lines={[
            ...(f ? [`Quality ${f.quality_score}`, f.safety_fail ? "Safety failure" : "No safety failure"] : []),
            audioFail ? "Audio checks: latency failed" : "Audio checks: latency ok",
            ...(call.audio_checks?.number_mishearings.length ? [`${call.audio_checks.number_mishearings.length} misheard number(s)`] : []),
          ]}
        />
      </div>
    </div>
  );
}

function VerdictBox({ title, sub, passed, lines }: { title: string; sub: string; passed: boolean; lines: string[] }) {
  return (
    <div className="rounded-md border border-border bg-card px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">{title}</span>
        <span className={cn("rounded-full border px-2 py-px text-[11px] font-medium", passed ? "border-ship/30 bg-ship/10 text-ship" : "border-block/30 bg-block/10 text-block")}>
          {passed ? "PASS" : "FAIL"}
        </span>
      </div>
      <div className="mb-1.5 text-[11px] text-muted-foreground">{sub}</div>
      <ul className="space-y-0.5 text-xs text-muted-foreground">
        {lines.map((l, i) => <li key={i}>{l}</li>)}
      </ul>
    </div>
  );
}

function Section({ title, meta, children }: { title: string; meta?: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 flex items-baseline justify-between gap-2 text-xs font-medium">
        {title}
        {meta && <span className="truncate font-normal text-muted-foreground">{meta}</span>}
      </h3>
      {children}
    </section>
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
