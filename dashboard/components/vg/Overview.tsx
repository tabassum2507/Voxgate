"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, AudioLines, Gavel, PhoneOutgoing } from "lucide-react";
import { useWorkspace } from "@/lib/workspace";
import { CHECK_NAME, activity, fmtDate, fmtMs, fmtNum, fmtUsd, versionName } from "@/lib/vg";
import { cn } from "@/lib/utils";
import { CATEGORIES, type RunListItemX } from "@/lib/types";
import { RunComparisonChart } from "./charts";
import { DecisionDot, DecisionPill, ErrorBlock, LoadingBlock, NoRuns, PageHeader, Panel, Stat, Table, Td, Th, rowHover } from "./ui";

const SUBTITLE = "Priya · Hinglish candidate-screening voice agent";

export function Overview() {
  const { runs, catalog, error, loading } = useWorkspace();
  if (error) return <ErrorBlock message={error} />;
  if (loading || !runs || !catalog)
    return (
      <>
        <PageHeader title="Overview" description={SUBTITLE} />
        <LoadingBlock rows={6} />
      </>
    );
  if (!runs.length)
    return (
      <>
        <PageHeader title="Overview" description={SUBTITLE} />
        <NoRuns />
      </>
    );
  return <OverviewBody runs={runs} />;
}

function OverviewBody({ runs }: { runs: RunListItemX[] }) {
  const latest = runs[0];
  const failed = latest.scored_calls ? latest.scored_calls - (latest.passed_calls ?? 0) : null;
  return (
    <>
      <PageHeader title="Overview" description={SUBTITLE} />
      <VerdictHero run={latest} />

      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Test calls" value={latest.n_cases} sub={`${latest.scored_calls} scored`} />
        <Stat label="Quality score" value={fmtNum(latest.category_scores?.quality, 1)} sub="mean judge score, 0–100" />
        <Stat label="Median response delay" value={fmtMs(latest.median_delay_ms)} sub="all caller turns" />
        <Stat label="p90 response delay" value={fmtMs(latest.p90_delay_ms)} sub="all caller turns" />
        <Stat
          label="Failed calls"
          value={<span className={failed ? "text-block" : undefined}>{failed ?? "–"}</span>}
          sub={latest.scored_calls ? `of ${latest.scored_calls} scored` : "not scored"}
        />
        <Stat label="Est. cost per turn" value={fmtUsd(latest.cost_per_turn_usd)} sub="agent tokens, list price" />
      </div>

      <div className="mt-3 grid gap-3 lg:grid-cols-5">
        <Panel title="Run comparison" meta="calls passing each check" className="lg:col-span-3">
          <RunComparisonChart runs={runs} />
        </Panel>
        <KeyFinding runs={runs} />
      </div>

      <div className="mt-3 grid gap-3 lg:grid-cols-5">
        <Panel title="Release history" meta="one row per run" className="lg:col-span-3" bodyClassName="p-0">
          <ReleaseHistory runs={runs} />
        </Panel>
        <Panel title="Recent activity" className="lg:col-span-2" bodyClassName="p-0">
          <Activity runs={runs} />
        </Panel>
      </div>

      <HowItWorks />
    </>
  );
}

const HERO_TONE: Record<string, string> = {
  SHIP: "border-ship/30 bg-ship/[0.04]",
  REVIEW: "border-review/30 bg-review/[0.04]",
  BLOCK: "border-block/30 bg-block/[0.04]",
};

function VerdictHero({ run }: { run: RunListItemX }) {
  const { catalog } = useWorkspace();
  return (
    <section className={cn("rounded-lg border p-5", HERO_TONE[run.decision] ?? "border-border bg-card")}>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="text-xs text-muted-foreground">Latest release decision</div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="flex items-center gap-2.5 text-[28px] font-semibold tracking-tight">
              <DecisionDot decision={run.decision} className="size-2.5" />
              {run.decision === "UNKNOWN" ? "No result" : run.decision}
            </span>
            <span className="text-[13px] text-muted-foreground">
              <span className="text-foreground">{versionName(catalog, run.agent_version)}</span> · {fmtDate(run.date, true)}{" "}
              <span className="font-mono text-[10px] text-muted-foreground/70" title="Run ID">{run.run_id}</span>
            </span>
          </div>
          {run.explanation && <p className="mt-2 max-w-3xl text-[13px] leading-relaxed">{run.explanation}</p>}
        </div>
        <Link
          href="/release"
          className="inline-flex h-7 shrink-0 items-center gap-1.5 self-start rounded-md border border-border bg-card px-2.5 text-xs font-medium transition-colors duration-150 hover:bg-hover"
        >
          Release details <ArrowRight className="size-3" />
        </Link>
      </div>
    </section>
  );
}

function ReleaseHistory({ runs }: { runs: RunListItemX[] }) {
  const { catalog, setRunId, runId } = useWorkspace();
  const router = useRouter();
  const oldestFirst = [...runs].reverse();
  return (
    <Table className="rounded-none border-0">
      <thead>
        <tr>
          <Th>Run</Th>
          <Th>Decision</Th>
          {CATEGORIES.map((c) => (
            <Th key={c} className="hidden text-right sm:table-cell">{CHECK_NAME[c]}</Th>
          ))}
          <Th className="w-6" />
        </tr>
      </thead>
      <tbody>
        {oldestFirst.map((r) => (
          <tr
            key={r.run_id}
            className={cn(rowHover, r.run_id === runId && "bg-secondary/60")}
            onClick={() => {
              setRunId(r.run_id);
              router.push("/runs");
            }}
          >
            <Td>
              <div title={`Run ID: ${r.run_id}`}>{versionName(catalog, r.agent_version)}</div>
              <div className="text-[11px] text-muted-foreground">{fmtDate(r.date, true)}</div>
            </Td>
            <Td><DecisionPill decision={r.decision} /></Td>
            {CATEGORIES.map((c) => (
              <Td key={c} className="tnum hidden text-right sm:table-cell">
                {r.category_passed ? (
                  <span className={r.category_passed[c] < r.scored_calls ? "text-foreground" : "text-ship"}>
                    {r.category_passed[c]}
                    <span className="text-muted-foreground">/{r.scored_calls}</span>
                  </span>
                ) : (
                  "–"
                )}
              </Td>
            ))}
            <Td className="text-muted-foreground"><ArrowRight className="size-3.5" /></Td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr className="border-t border-border">
          <td colSpan={7} className="px-3 py-2 text-[11px] text-muted-foreground">
            Calls passing each check, out of the scored calls. Click a run to open it.
          </td>
        </tr>
      </tfoot>
    </Table>
  );
}

function KeyFinding({ runs }: { runs: RunListItemX[] }) {
  const { catalog } = useWorkspace();
  const run = runs.find((r) => r.has_finding && (r.transcript_judge?.scored ?? 0) > 0);
  if (!run?.transcript_judge) return null;
  const t = run.transcript_judge;
  const parts = [
    t.by_latency.length && `${t.by_latency.length} on latency (slow replies, dead air, long monologues)`,
    t.by_hearing.length && `${t.by_hearing.length} on misheard numbers`,
    t.by_full_judge.length && `${t.by_full_judge.length} with the full judge`,
  ].filter(Boolean) as string[];
  return (
    <Panel title="Key finding" meta={versionName(catalog, run.agent_version)} className="lg:col-span-2">
      <p className="text-[13px] font-medium leading-snug">What a transcript-only judge misses</p>
      <div className="mt-3 flex items-baseline gap-2">
        <span className="tnum text-[28px] font-semibold tracking-tight">{t.missed.length}</span>
        <span className="text-[13px] text-muted-foreground">
          of {t.transcript_passed} calls it passed actually failed
        </span>
      </div>
      <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
        A judge that reads only the transcript passed {t.transcript_passed} of {t.scored} scored calls. Checking the audio
        failed {t.missed.length} of them{parts.length ? `: ${parts.join(", ")}` : ""}.
      </p>
      {t.missed.length > 0 && <p className="mt-2 font-mono text-[11px] text-muted-foreground">{t.missed.join(" · ")}</p>}
      <Link href="/finding" className="mt-3 inline-flex items-center gap-1 text-xs text-primary hover:underline">
        Read the finding <ArrowRight className="size-3" />
      </Link>
    </Panel>
  );
}

const ACTIVITY_TONE: Record<string, string> = {
  recorded: "bg-muted-foreground/50",
  evaluated: "bg-primary",
  regression: "bg-review",
};

function Activity({ runs }: { runs: RunListItemX[] }) {
  const { catalog } = useWorkspace();
  const items = activity(runs, catalog).slice(0, 8);
  if (!items.length) return <p className="p-4 text-[13px] text-muted-foreground">No activity yet.</p>;
  return (
    <ol className="divide-y divide-border">
      {items.map((it, i) => (
        <li key={i} className="flex items-start gap-3 px-4 py-2.5 text-[13px]">
          {it.kind === "decision" ? (
            <DecisionDot decision={it.run.decision} className="mt-1.5" />
          ) : (
            <span aria-hidden className={cn("mt-1.5 inline-block size-1.5 shrink-0 rounded-full", ACTIVITY_TONE[it.kind])} />
          )}
          <div className="min-w-0 flex-1">
            <div className="sm:truncate">{it.text}</div>
            {it.detail && <div className="truncate text-xs text-muted-foreground">{it.detail}</div>}
          </div>
          <time className="tnum shrink-0 text-xs text-muted-foreground" dateTime={it.at}>{fmtDate(it.at, true)}</time>
        </li>
      ))}
    </ol>
  );
}

const STEPS = [
  { icon: PhoneOutgoing, title: "Synthetic calls", text: "Pre-recorded Hinglish callers (Piper TTS + background noise) talk to the agent." },
  { icon: AudioLines, title: "Audio + LLM-judge checks", text: "Reply delay, dead air, monologues and mishearing from the audio; quality and safety from a judge." },
  { icon: Gavel, title: "Release decision", text: "Thresholds per category turn the scores into SHIP, REVIEW or BLOCK." },
];

function HowItWorks() {
  return (
    <Panel title="How Voxgate works" className="mt-3">
      <ol className="grid gap-4 md:grid-cols-3">
        {STEPS.map((s, i) => (
          <li key={s.title} className="flex gap-3">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-md border border-border bg-background text-muted-foreground">
              <s.icon className="size-3.5" />
            </span>
            <div className="min-w-0">
              <div className="text-[13px] font-medium">
                <span className="tnum mr-1.5 text-muted-foreground">{i + 1}</span>
                {s.title}
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">{s.text}</p>
            </div>
          </li>
        ))}
      </ol>
    </Panel>
  );
}
