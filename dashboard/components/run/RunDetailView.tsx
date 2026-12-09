"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, BarChart3, EarOff, FileText, ShieldAlert, ShieldCheck } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api } from "@/lib/api";
import {
  ALL_CATEGORIES,
  CATEGORY_LABEL,
  type AnyCategory,
  callFailed,
  callVerdict,
  categoryVerdict,
  deltaPct,
  fmtMs,
  fmtScore,
  missedByTranscriptJudge,
} from "@/lib/derive";
import { STATUS_CLASSES, VERDICT_LABEL, VERDICT_STATUS, decisionStatus } from "@/lib/status";
import type { CallSummary, RunDetail } from "@/lib/types";
import { useData } from "@/lib/useData";
import { cn } from "@/lib/utils";
import { COPY, plainReason, versionBlurb, versionName } from "@/lib/labels";
import {
  BackLink,
  CheckMark,
  DecisionWithLabel,
  ErrorState,
  StatusDot,
  TechRow,
  TechnicalDetails,
  formatDate,
  notScoredText,
} from "../common";
import { CompareChart } from "./CompareChart";

export function RunDetailView() {
  const { id: rawId } = useParams<{ id: string }>();
  const id = decodeURIComponent(rawId);
  const { data: run, error, loading } = useData(`run:${id}`, () => api.run(id));
  const [compare, setCompare] = useState(false);

  if (loading) return <RunSkeleton />;
  if (error || !run) return <ErrorState message={error ?? "empty response"} />;

  const hasBaseline = !!run.baseline_scores;
  return (
    <div className="space-y-6">
      <BackLink href="/">{COPY.backToResults}</BackLink>
      <Hero run={run} />

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{COPY.runChecks}</h2>
          <label
            className={cn(
              "flex cursor-pointer select-none items-center gap-2 rounded-lg border border-border px-3 py-1.5 text-sm transition-colors hover:bg-white/[0.02]",
              !hasBaseline && "cursor-not-allowed opacity-50",
            )}
            title={hasBaseline ? undefined : "No baseline set: python -m gate.gate --run <id> --set-baseline"}
          >
            <BarChart3 className="size-4 text-primary" />
            Compare with baseline
            <input
              type="checkbox"
              className="sr-only"
              checked={compare && hasBaseline}
              disabled={!hasBaseline}
              onChange={(e) => setCompare(e.target.checked)}
            />
            <span
              className={cn(
                "relative h-4 w-7 rounded-full transition-colors",
                compare && hasBaseline ? "bg-primary" : "bg-white/10",
              )}
            >
              <span
                className={cn(
                  "absolute top-0.5 size-3 rounded-full bg-white transition-all",
                  compare && hasBaseline ? "left-3.5" : "left-0.5",
                )}
              />
            </span>
          </label>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {ALL_CATEGORIES.map((cat) => (
            <StatCard key={cat} run={run} category={cat} />
          ))}
        </div>
        {compare && hasBaseline && <CompareChart run={run} />}
      </section>

      <MissedCallout run={run} />
      <CallsTable run={run} />
      <TechnicalDetails plain>
        <IntegrityCard run={run} />
      </TechnicalDetails>
    </div>
  );
}

// ------------------------------------------------------------------ hero
function Hero({ run }: { run: RunDetail }) {
  const s = STATUS_CLASSES[decisionStatus(run.decision)];
  const pending = notScoredText(run.metrics.calls - run.metrics.scored_calls, run.metrics.calls);
  const blurb = versionBlurb(run.agent_version);
  return (
    <Card className={cn("overflow-hidden border-l-4", s.border)}>
      <CardContent className="grid gap-8 p-6 sm:p-8 lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
        <div className="space-y-5">
          <div className="space-y-1">
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{versionName(run.agent_version)}</h1>
            {blurb && <p className="text-base text-muted-foreground">{blurb}</p>}
          </div>
          <DecisionWithLabel decision={run.decision} size="lg" stacked />
          {pending && <p className="text-base text-incomplete">{pending}. Reload to see new scores.</p>}
          <ul className="space-y-2.5">
            {ALL_CATEGORIES.map((cat) => (
              <li key={cat}>
                <CheckMark category={cat} verdict={categoryVerdict(run, cat)} />
              </li>
            ))}
          </ul>
        </div>

        <div className="space-y-5">
          <h2 className="text-lg font-semibold">{COPY.runWhy}</h2>
          {run.reasons.length === 0 ? (
            <p className="text-lg">{COPY.runAllGood}</p>
          ) : (
            <ol className="space-y-4">
              {run.reasons.slice(0, 3).map((r, i) => {
                const rs = STATUS_CLASSES[decisionStatus(r.severity)];
                return (
                  <li key={i} className="flex gap-3.5">
                    <span
                      className={cn(
                        "flex size-7 shrink-0 items-center justify-center rounded-full font-mono text-sm font-semibold",
                        rs.bg,
                        rs.text,
                      )}
                    >
                      {i + 1}
                    </span>
                    <p className="text-lg leading-snug">{plainReason(r, run.metrics.calls)}</p>
                  </li>
                );
              })}
            </ol>
          )}
          <Link
            href={`/finding?id=${encodeURIComponent(run.run_id)}`}
            className="inline-flex w-fit items-center gap-1.5 text-base text-primary hover:underline"
          >
            <FileText className="size-4" /> What reading the transcript alone would have missed
          </Link>
          <TechnicalDetails>
            <TechRow label="run" value={run.run_id} />
            <TechRow label="prompt version" value={versionName(run.agent_version)} />
            <TechRow label="agent model" value={run.integrity?.configured_model} />
            <TechRow label="started" value={formatDate(run.started_at)} />
            <TechRow label="git commit" value={run.git_commit} />
            <TechRow label="gate decision" value={run.decision_label ?? run.decision} />
            <TechRow
              label="delays"
              value={`median ${fmtMs(run.metrics.median_delay_ms)} · p90 ${fmtMs(run.metrics.p90_delay_ms)}`}
            />
            <TechRow
              label="cost"
              value={run.metrics.cost_usd_per_call !== null ? `$${run.metrics.cost_usd_per_call.toFixed(4)}/call` : "-"}
            />
            {run.reasons.map((r, i) => (
              <TechRow key={i} label={`rule ${r.severity} · ${r.category}`} value={r.reason} />
            ))}
          </TechnicalDetails>
        </div>
      </CardContent>
    </Card>
  );
}

// ------------------------------------------------------------- integrity
const MODEL_COLOURS = ["bg-primary", "bg-review", "bg-sky-500", "bg-pink-500", "bg-incomplete"];

function IntegrityCard({ run }: { run: RunDetail }) {
  const integ = run.integrity;
  if (!integ || integ.agent_turns === 0) return null;
  const models = Object.entries(integ.turns_by_model).sort((a, b) => {
    if (a[0] === integ.configured_model) return -1;
    if (b[0] === integ.configured_model) return 1;
    return b[1] - a[1];
  });
  const errors = Object.entries(integ.runner_errors);
  const Icon = integ.comparable ? ShieldCheck : ShieldAlert;
  return (
    <Card className={cn(!integ.comparable && "border-review/50 bg-review/[0.06]")}>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <Icon className={cn("size-5", integ.comparable ? "text-ship" : "text-review")} />
            <div>
              <p className="text-sm font-semibold">
                Run integrity: {integ.comparable ? "comparable" : "not comparable"}
              </p>
              <p className="text-xs text-muted-foreground">
                Configured agent model <span className="font-mono text-foreground">{integ.configured_model ?? "-"}</span>
                {integ.fallback_allowed !== null && ` · fallbacks ${integ.fallback_allowed ? "allowed" : "off"}`}
              </p>
            </div>
          </div>
          <p className="font-mono text-sm">
            <span className={cn(integ.fallback_share > 0.1 ? "text-review" : "text-muted-foreground")}>
              {Math.round(integ.fallback_share * 100)}%
            </span>{" "}
            <span className="text-muted-foreground">of {integ.agent_turns} turns by a fallback</span>
          </p>
        </div>

        <div className="flex h-2 w-full overflow-hidden rounded-full bg-white/[0.06]">
          {models.map(([m, n], i) => (
            <div
              key={m}
              className={cn("h-full", m === integ.configured_model ? "bg-ship" : MODEL_COLOURS[i % MODEL_COLOURS.length])}
              style={{ width: `${(100 * n) / integ.agent_turns}%` }}
              title={`${m}: ${n} turns`}
            />
          ))}
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs">
          {models.map(([m, n], i) => (
            <span key={m} className="flex items-center gap-1.5">
              <span
                className={cn("size-2 rounded-full", m === integ.configured_model ? "bg-ship" : MODEL_COLOURS[i % MODEL_COLOURS.length])}
              />
              <span className="font-mono">{m}</span>
              <span className="text-muted-foreground">
                {n} turns{m === integ.configured_model ? " · configured" : " · fallback"}
              </span>
            </span>
          ))}
        </div>

        {errors.length > 0 && (
          <div className="space-y-1.5 rounded-lg border border-block/40 bg-block/10 p-3 text-xs">
            <p className="font-semibold text-block">
              {errors.length} {errors.length === 1 ? "case" : "cases"} stopped with a runner error
            </p>
            {errors.map(([c, e]) => (
              <p key={c} className="truncate font-mono text-muted-foreground" title={e}>
                <Link href={`/runs/${encodeURIComponent(run.run_id)}/calls/${c}`} className="text-foreground hover:underline">
                  {c}
                </Link>{" "}
                {e}
              </p>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// -------------------------------------------------------------- stat card
function StatCard({ run, category }: { run: RunDetail; category: AnyCategory }) {
  const score = run.category_scores?.[category] ?? null;
  const base = run.baseline_scores?.[category] ?? null;
  const verdict = categoryVerdict(run, category);
  const delta = deltaPct(score, base);
  const failing = run.failing_cases[category]?.length ?? 0;
  return (
    <Card className="transition-colors hover:bg-[#15151d]">
      <CardContent className="space-y-2 p-4">
        <div className="flex items-center justify-between">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{CATEGORY_LABEL[category]}</p>
          <Tooltip>
            <TooltipTrigger asChild>
              <span>
                <StatusDot status={VERDICT_STATUS[verdict]} />
              </span>
            </TooltipTrigger>
            <TooltipContent>
              {category === "hearing" ? "Shown for information only; it never changes the decision" : VERDICT_LABEL[verdict]}
            </TooltipContent>
          </Tooltip>
        </div>
        <p className={cn("font-mono text-3xl font-semibold tabular-nums", score === null && "text-muted-foreground")}>
          {fmtScore(score)}
        </p>
        <div className="flex items-center justify-between gap-2 text-xs">
          {delta === null ? (
            <span className="text-muted-foreground">{base === null ? "no baseline" : "-"}</span>
          ) : (
            <span className={cn("font-medium", delta > 0 ? "text-ship" : delta < 0 ? "text-block" : "text-muted-foreground")}>
              {delta > 0 ? "▲" : delta < 0 ? "▼" : "="} {Math.abs(delta).toFixed(0)}% vs baseline
            </span>
          )}
          <span className="text-muted-foreground">{score === null ? "" : failing ? `${failing} failing` : "0 failing"}</span>
        </div>
      </CardContent>
    </Card>
  );
}

// ------------------------------------------------------- headline finding
function MissedCallout({ run }: { run: RunDetail }) {
  const missed = run.calls.filter(missedByTranscriptJudge);
  const scored = run.calls.filter((c) => c.scored).length;
  return (
    <Card className="border-primary/40 bg-primary/[0.07]">
      <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <div className="flex items-center gap-4 sm:w-1/2">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
            <EarOff className="size-5" />
          </span>
          <div>
            <p className="text-sm font-medium uppercase tracking-wide text-primary">Missed by reading the transcript</p>
            <p className="text-lg font-semibold leading-snug">
              {scored === 0 ? (
                <span className="text-muted-foreground">Not scored yet</span>
              ) : (
                <>
                  <span className="font-mono text-primary">{missed.length}</span>{" "}
                  {missed.length === 1 ? "call" : "calls"} looked fine in the transcript but failed once the audio was checked
                </>
              )}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 sm:w-1/2 sm:justify-end">
          {missed.map((c) => (
            <Link
              key={c.case_id}
              href={`/runs/${encodeURIComponent(run.run_id)}/calls/${c.case_id}`}
              className="rounded-md border border-primary/40 bg-primary/10 px-2.5 py-1 font-mono text-sm text-primary transition-colors hover:bg-primary/20"
            >
              {c.case_id}
            </Link>
          ))}
          {scored > 0 && missed.length === 0 && (
            <span className="text-sm text-muted-foreground">None in the calls scored so far.</span>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

// ------------------------------------------------------------- calls table
type Filter = "all" | "failed" | "missed" | "unscored";
type SortKey = "case" | "category" | "quality";

function CallsTable({ run }: { run: RunDetail }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "case", dir: 1 });

  const counts = {
    all: run.calls.length,
    failed: run.calls.filter((c) => callFailed(run, c)).length,
    missed: run.calls.filter(missedByTranscriptJudge).length,
    unscored: run.calls.filter((c) => !c.scored).length,
  };

  const rows = useMemo(() => {
    const keep: Record<Filter, (c: CallSummary) => boolean> = {
      all: () => true,
      failed: (c) => callFailed(run, c),
      missed: missedByTranscriptJudge,
      unscored: (c) => !c.scored,
    };
    const value = (c: CallSummary): string | number =>
      sort.key === "quality" ? (c.quality_score ?? -1) : sort.key === "category" ? `${c.category}${c.case_id}` : c.case_id;
    return run.calls
      .filter(keep[filter])
      .sort((a, b) => (value(a) < value(b) ? -sort.dir : value(a) > value(b) ? sort.dir : 0));
  }, [run, filter, sort]);

  const sortBy = (key: SortKey) => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : 1 }));

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <CardTitle className="text-lg">{COPY.runCalls}</CardTitle>
        <Tabs value={filter} onValueChange={(v) => setFilter(v as Filter)}>
          {/* one row on desktop, wraps on small screens; never scrolls */}
          <TabsList className="h-auto w-full flex-wrap justify-start gap-1 overflow-visible lg:w-fit lg:flex-nowrap">
            <TabsTrigger value="all">All <Count n={counts.all} /></TabsTrigger>
            <TabsTrigger value="failed">Failed <Count n={counts.failed} /></TabsTrigger>
            <TabsTrigger value="missed">Looked fine in transcript <Count n={counts.missed} /></TabsTrigger>
            <TabsTrigger value="unscored">Not scored <Count n={counts.unscored} /></TabsTrigger>
          </TabsList>
        </Tabs>
      </CardHeader>
      <CardContent className="px-0 pb-2">
        <Table className="min-w-[880px]">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <SortHead label="Call" active={sort.key === "case"} dir={sort.dir} onClick={() => sortBy("case")} className="pl-5" />
              <TableHead>What happens on the call</TableHead>
              <SortHead label="Tests" active={sort.key === "category"} dir={sort.dir} onClick={() => sortBy("category")} />
              {ALL_CATEGORIES.map((c) => (
                <TableHead key={c} className="max-w-[110px] whitespace-normal normal-case leading-tight">
                  {CATEGORY_LABEL[c]}
                </TableHead>
              ))}
              <TableHead className="pr-5">Note</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={9} className="py-10 text-center text-muted-foreground">
                  No calls in this view.
                </TableCell>
              </TableRow>
            ) : (
              rows.map((call) => (
                <TableRow key={call.case_id} className={cn(!call.scored && "opacity-70")}>
                  <TableCell className="pl-5">
                    <Link
                      href={`/runs/${encodeURIComponent(run.run_id)}/calls/${call.case_id}`}
                      className="font-mono font-medium text-primary hover:underline"
                    >
                      {call.case_id}
                    </Link>
                  </TableCell>
                  <TableCell className="min-w-[220px] max-w-[320px] whitespace-normal leading-snug">
                    {call.title}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {CATEGORY_LABEL[call.category as AnyCategory] ?? call.category}
                  </TableCell>
                  {ALL_CATEGORIES.map((c) => (
                    <TableCell key={c}>
                      <CheckMark category={c} verdict={callVerdict(run, call, c)} showLabel={false} />
                    </TableCell>
                  ))}
                  <TableCell className="pr-5">
                    {!call.scored ? (
                      <span className="text-xs text-muted-foreground" title={call.error ?? undefined}>
                        {call.error ? "judge error" : "not scored yet"}
                      </span>
                    ) : missedByTranscriptJudge(call) ? (
                      <span className="rounded-full bg-primary/15 px-2.5 py-0.5 text-xs font-medium text-primary">
                        looked fine in transcript only
                      </span>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function Count({ n }: { n: number }) {
  return <span className="rounded bg-white/[0.06] px-1.5 font-mono text-[11px] text-muted-foreground">{n}</span>;
}

function SortHead({
  label,
  active,
  dir,
  onClick,
  className,
}: {
  label: string;
  active: boolean;
  dir: 1 | -1;
  onClick: () => void;
  className?: string;
}) {
  const Icon = !active ? ArrowUpDown : dir === 1 ? ArrowUp : ArrowDown;
  return (
    <TableHead className={className}>
      <button onClick={onClick} className={cn("inline-flex items-center gap-1 uppercase hover:text-foreground", active && "text-foreground")}>
        {label}
        <Icon className="size-3" />
      </button>
    </TableHead>
  );
}

function RunSkeleton() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-4 w-24" />
      <Skeleton className="h-44 w-full rounded-xl" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-28 rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-24 w-full rounded-xl" />
      <Skeleton className="h-96 w-full rounded-xl" />
    </div>
  );
}
