"use client";

import Link from "next/link";
import { ArrowRight, GitCompareArrows } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { ALL_CATEGORIES, CATEGORY_LABEL, categoryVerdict, unscoredCount } from "@/lib/derive";
import type { RunDetail, RunListItem } from "@/lib/types";
import { useData } from "@/lib/useData";
import { DecisionBadge, ErrorState, ScoredBar, VerdictChip, formatDate, notScoredText } from "../common";

const runHref = (id: string) => `/runs/${encodeURIComponent(id)}`;

async function loadRuns(): Promise<{ runs: RunListItem[]; details: Record<string, RunDetail | null> }> {
  // runs/_old is already left out by the API; also guard an older static export.
  const runs = (await api.runs()).filter((r) => !/^[._]/.test(r.run_id));
  const details = await Promise.all(runs.map((r) => api.run(r.run_id).catch(() => null)));
  return { runs, details: Object.fromEntries(runs.map((r, i) => [r.run_id, details[i]])) };
}

export function RunsHome() {
  const { data, error, loading } = useData("runs-home", loadRuns);

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Runs</h1>
        <p className="text-sm text-muted-foreground">
          Every run plays 20 scripted calls against one prompt version and gets a release decision.
        </p>
      </div>

      {loading ? (
        <RunsSkeleton />
      ) : error || !data ? (
        <ErrorState message={error ?? "empty response"} />
      ) : data.runs.length === 0 ? (
        <Card>
          <CardContent className="text-sm text-muted-foreground">
            No runs yet. Start one with <code className="font-mono text-foreground">voxgate run --agent v1_good</code>.
          </CardContent>
        </Card>
      ) : (
        <>
          <LatestComparison runs={data.runs} />
          <section className="space-y-3">
            <h2 className="text-sm font-medium text-muted-foreground">All runs</h2>
            <div className="space-y-2">
              {data.runs.map((run) => (
                <RunRow key={run.run_id} run={run} detail={data.details[run.run_id]} />
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function LatestComparison({ runs }: { runs: RunListItem[] }) {
  const latest = (v: string) => runs.find((r) => r.agent_version === v); // runs are newest first
  const a = latest("v1_good");
  const b = latest("v2_broken");
  if (!a && !b) return null;
  return (
    <Card>
      <CardContent className="flex flex-col gap-5 sm:flex-row sm:items-center">
        <div className="flex items-center gap-2 text-sm text-muted-foreground sm:w-44">
          <GitCompareArrows className="size-4 text-primary" />
          Latest comparison
        </div>
        <div className="flex flex-1 flex-col items-stretch gap-3 sm:flex-row sm:items-center">
          <CompareSide run={a} version="v1_good" />
          <ArrowRight className="mx-auto size-5 shrink-0 rotate-90 text-muted-foreground sm:rotate-0" />
          <CompareSide run={b} version="v2_broken" />
        </div>
      </CardContent>
    </Card>
  );
}

function CompareSide({ run, version }: { run?: RunListItem; version: string }) {
  if (!run)
    return (
      <div className="flex-1 rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">
        No {version} run yet
      </div>
    );
  const pending = notScoredText(unscoredCount(run), run.n_cases);
  return (
    <Link
      href={runHref(run.run_id)}
      className="flex flex-1 items-center gap-3 rounded-lg border border-border p-3 transition-colors hover:border-primary/50 hover:bg-white/[0.02]"
    >
      <DecisionBadge decision={run.decision} size="md" />
      <div className="min-w-0">
        <p className="font-semibold">{run.agent_version}</p>
        <p className="truncate text-xs text-muted-foreground">{pending ?? formatDate(run.date)}</p>
      </div>
    </Link>
  );
}

function RunRow({ run, detail }: { run: RunListItem; detail: RunDetail | null }) {
  const pending = notScoredText(unscoredCount(run), run.n_cases);
  return (
    <Link href={runHref(run.run_id)} className="block">
      <Card className="transition-colors hover:border-primary/40 hover:bg-[#15151d]">
        <div className="flex flex-col gap-4 p-4 md:flex-row md:items-center md:gap-6">
          {/* fixed-width status column: never overlaps the text */}
          <div className="flex shrink-0 md:w-[140px] md:justify-center">
            <DecisionBadge decision={run.decision} size="md" />
          </div>

          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex flex-wrap items-baseline gap-x-3">
              <p className="font-semibold">{run.agent_version}</p>
              <p className="text-sm text-muted-foreground">{formatDate(run.date)}</p>
            </div>
            <p className="truncate font-mono text-xs text-muted-foreground">{run.run_id}</p>
            {run.comparable === false && (
              <p className="text-xs font-medium text-review">not comparable: agent model or runner problems</p>
            )}
            {pending && <p className="text-xs font-medium text-incomplete">{pending}</p>}
            {!run.finished_at && <p className="text-xs font-medium text-review">agent run in progress</p>}
          </div>

          <div className="w-full shrink-0 md:w-36">
            <ScoredBar scored={run.scored_calls} total={run.n_cases} />
          </div>

          <div className="flex flex-wrap gap-1.5 md:w-[260px] md:justify-end lg:w-[410px] lg:flex-nowrap">
            {ALL_CATEGORIES.map((cat) => (
              <VerdictChip
                key={cat}
                label={CATEGORY_LABEL[cat]}
                verdict={detail ? categoryVerdict(detail, cat) : "none"}
              />
            ))}
          </div>
        </div>
      </Card>
    </Link>
  );
}

function RunsSkeleton() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-24 w-full rounded-xl" />
      <div className="space-y-2">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-20 w-full rounded-xl" />
        ))}
      </div>
    </div>
  );
}
