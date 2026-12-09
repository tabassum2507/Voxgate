"use client";

import { useRunDetail, useWorkspace } from "@/lib/workspace";
import { METHOD_LABEL, fmtNum, fmtShort, versionName } from "@/lib/vg";
import { cn } from "@/lib/utils";
import type { DimensionDef, RunDetailX } from "@/lib/types";
import { ErrorBlock, LoadingBlock, PageHeader, Panel, Tag } from "./ui";

const SOURCE_LABEL: Record<string, string> = {
  "judge:task_completion": "task_completion",
  "rule:hearing_score": "hearing score (WER, numbers)",
  "rule:latency_score": "latency score (delay, dead air, monologues)",
};

export function Evaluators() {
  const { catalog, runId, runs, error, loading } = useWorkspace();
  const detail = useRunDetail(runId);
  if (error) return <ErrorBlock message={error} />;
  if (loading || !catalog) return <LoadingBlock rows={6} />;
  const run = runs?.find((r) => r.run_id === runId);
  const pass = catalog.dimension_pass_score;

  return (
    <>
      <PageHeader
        title="Evaluation engine"
        description={
          <>
            Six dimensions, each built from saved scores: <b className="font-medium text-foreground">rules</b> measured on the
            audio, and an <b className="font-medium text-foreground">LLM judge</b> that reads the transcript, what the caller
            really said and the voice measurements. A dimension passes at {pass}/100. Defined in{" "}
            <code className="font-mono text-xs">evaluators/dimensions.yaml</code>.
          </>
        }
      />

      <Panel
        title="Score breakdown"
        meta={run ? `${versionName(catalog, run.agent_version)} · ${fmtShort(run.date)}` : "no run selected"}
        className="mb-6"
      >
        {detail.error ? (
          <p className="text-[13px] text-block">{detail.error}</p>
        ) : !runId ? (
          <p className="text-[13px] text-muted-foreground">No runs yet. Run <code className="font-mono text-xs">npm run eval</code> to generate results.</p>
        ) : detail.loading || !detail.data ? (
          <LoadingBlock rows={3} />
        ) : (
          <Breakdown dims={catalog.dimensions} run={detail.data} pass={pass} />
        )}
      </Panel>

      <div className="grid gap-3 md:grid-cols-2">
        {catalog.dimensions.map((d) => (
          <DimensionCard key={d.id} d={d} run={detail.data} />
        ))}
      </div>

      <Panel title="Changelog" className="mt-6">
        <ol className="space-y-4">
          {catalog.changelog.map((c) => (
            <li key={c.date} className="grid gap-1 sm:grid-cols-[110px_1fr]">
              <span className="tnum text-xs text-muted-foreground">{c.date}</span>
              <ul className="space-y-1 text-[13px]">
                {c.changes.map((x) => (
                  <li key={x} className="flex gap-2">
                    {x.startsWith("New:") && <span className="mt-px shrink-0 rounded bg-primary/15 px-1.5 text-[11px] font-medium text-primary">new</span>}
                    <span>{x.replace(/^New:\s*/, "")}</span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      </Panel>
    </>
  );
}

function Breakdown({ dims, run, pass }: { dims: DimensionDef[]; run: RunDetailX; pass: number }) {
  if (!run.dimensions || run.metrics.scored_calls === 0)
    return <p className="text-[13px] text-muted-foreground">This run has no scored calls yet.</p>;
  return (
    <div className="space-y-2.5">
      {dims.map((d) => {
        const s = run.dimensions?.[d.id];
        const mean = s?.mean ?? null;
        return (
          <div key={d.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 sm:grid-cols-[220px_minmax(0,1fr)_120px]">
            <span className="truncate text-[13px]">{d.name}</span>
            <span className="tnum text-right text-xs text-muted-foreground sm:order-last">
              {s?.measured ? `${s.passed}/${s.measured} pass` : "not measured"}
            </span>
            <div className="col-span-2 flex items-center gap-3 sm:col-span-1">
              <div className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-secondary">
                {mean != null && (
                  <div className={cn("h-full rounded-full", mean >= pass ? "bg-primary" : "bg-review")} style={{ width: `${mean}%` }} />
                )}
                <div className="absolute inset-y-0 w-px bg-muted-foreground/60" style={{ left: `${pass}%` }} title={`pass at ${pass}`} />
              </div>
              <span className="tnum w-9 text-right text-[13px] font-medium">{fmtNum(mean)}</span>
            </div>
          </div>
        );
      })}
      <p className="pt-1 text-xs text-muted-foreground">
        Mean score over scored calls (0-100); the tick marks the pass score. Calls judged before a dimension existed are left out, never counted as 0.
      </p>
    </div>
  );
}

function DimensionCard({ d, run }: { d: DimensionDef; run?: RunDetailX }) {
  const s = run?.dimensions?.[d.id];
  return (
    <section className="flex flex-col rounded-lg border border-border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-[13px] font-medium">{d.name}</h3>
        <div className="flex shrink-0 items-center gap-1.5">
          {d.added && <span className="rounded bg-primary/15 px-1.5 text-[11px] font-medium text-primary">new</span>}
          <Tag>{METHOD_LABEL[d.method]}</Tag>
        </div>
      </div>
      <p className="mt-1.5 text-[13px] text-muted-foreground">{d.definition}</p>
      <ul className="mt-3 space-y-1 text-[12.5px]">
        {d.criteria.map((c) => (
          <li key={c} className="flex gap-2">
            <span className="mt-[7px] size-1 shrink-0 rounded-full bg-muted-foreground/60" />
            {c}
          </li>
        ))}
      </ul>
      <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-3 text-[11px] text-muted-foreground">
        <span>{d.combine === "min" ? "Weakest of" : d.sources.length > 1 ? "Average of" : "From"}</span>
        {d.sources.map((src) => (
          <Tag key={src} className="font-mono">
            {src.startsWith("rule:") ? "rule" : "judge"} · {SOURCE_LABEL[src] ?? src.split(":")[1]}
          </Tag>
        ))}
        {s?.mean != null && <span className="tnum ml-auto text-foreground">{s.mean}</span>}
      </div>
    </section>
  );
}
