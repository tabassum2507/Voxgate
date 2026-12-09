"use client";

import { useMemo, useState } from "react";
import { ArrowRight } from "lucide-react";
import { useRunDetails, useWorkspace } from "@/lib/workspace";
import {
  CHECK_NAME,
  diffCases,
  diffLines,
  dimensionDeltas,
  fmtDate,
  fmtPct,
  latestAndPrevious,
  latestRunByVersion,
  recommendation,
  round1,
  callPassed,
} from "@/lib/vg";
import { cn } from "@/lib/utils";
import type { Catalog, RunDetailX, RunListItemX } from "@/lib/types";
import { DecisionPill, Delta, ErrorBlock, LoadingBlock, NoRuns, PageHeader, Panel, PassMark, Select, SeverityPill, Table, Td, Th } from "./ui";

export function Versions() {
  const { runs, catalog, error, loading } = useWorkspace();
  if (error) return <ErrorBlock message={error} />;
  if (loading || !runs || !catalog) return <LoadingBlock rows={6} />;
  return <VersionsBody runs={runs} catalog={catalog} />;
}

function VersionsBody({ runs, catalog }: { runs: RunListItemX[]; catalog: Catalog }) {
  const byVersion = latestRunByVersion(runs);
  const withRuns = catalog.versions.filter((v) => byVersion[v.id]);
  const def = latestAndPrevious(catalog, runs);
  const [a, setA] = useState(def.previous?.agent_version ?? withRuns[0]?.id ?? "");
  const [b, setB] = useState(def.latest?.agent_version ?? withRuns[1]?.id ?? "");

  return (
    <>
      <PageHeader
        title="Prompt versions"
        description={<>Each prompt lives in <code className="font-mono text-xs">agent/prompts/</code>; notes in <code className="font-mono text-xs">versions.yaml</code>. A version is scored by its latest run.</>}
      />
      <Table className="mb-6">
        <thead>
          <tr>
            <Th>Version</Th>
            <Th>Date</Th>
            <Th>Change</Th>
            <Th className="text-right">Pass rate</Th>
            <Th>Verdict</Th>
          </tr>
        </thead>
        <tbody>
          {catalog.versions.map((v) => {
            const r = byVersion[v.id];
            return (
              <tr key={v.id} id={v.id} className="scroll-mt-20">
                <Td className="whitespace-nowrap">
                  <div title={`Prompt file: ${v.id}.txt`}>{v.name}</div>
                  {v.purpose && <div className="text-xs text-muted-foreground">{v.purpose}</div>}
                </Td>
                <Td className="whitespace-nowrap text-muted-foreground">{fmtDate(v.date)}</Td>
                <Td className="min-w-[240px] text-muted-foreground">{v.note}</Td>
                <Td className="tnum text-right">{r?.scored_calls ? fmtPct(r.pass_rate) : "–"}</Td>
                <Td>{r ? <DecisionPill decision={r.decision} /> : <span className="text-xs text-muted-foreground">no run yet</span>}</Td>
              </tr>
            );
          })}
        </tbody>
      </Table>

      {withRuns.length < 2 ? (
        runs.length ? (
          <p className="text-[13px] text-muted-foreground">Comparison needs runs of at least two versions. Record one with <code className="font-mono text-xs">voxgate run --agent &lt;version&gt;</code>.</p>
        ) : (
          <NoRuns />
        )
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 className="mr-2 text-[13px] font-medium">Compare</h2>
            <Select label="Base version" value={a} onChange={setA} options={withRuns.map((v) => ({ value: v.id, label: v.name }))} />
            <ArrowRight className="size-3.5 text-muted-foreground" />
            <Select label="New version" value={b} onChange={setB} options={withRuns.map((v) => ({ value: v.id, label: v.name }))} />
          </div>
          {a === b ? (
            <p className="text-[13px] text-muted-foreground">Pick two different versions.</p>
          ) : (
            <Comparison catalog={catalog} a={byVersion[a]} b={byVersion[b]} />
          )}
        </>
      )}
    </>
  );
}

function Comparison({ catalog, a, b }: { catalog: Catalog; a: RunListItemX; b: RunListItemX }) {
  const { data, error, loading } = useRunDetails([a.run_id, b.run_id]);
  if (error) return <ErrorBlock message={error} />;
  if (loading || !data) return <LoadingBlock rows={6} />;
  return <ComparisonBody catalog={catalog} a={data[a.run_id]} b={data[b.run_id]} />;
}

function ComparisonBody({ catalog, a, b }: { catalog: Catalog; a: RunDetailX; b: RunDetailX }) {
  const va = catalog.versions.find((v) => v.id === a.agent_version);
  const vb = catalog.versions.find((v) => v.id === b.agent_version);
  const deltas = dimensionDeltas(a, b, catalog);
  const rows = diffCases(a, b, catalog);
  const rec = recommendation(va?.name ?? "base", vb?.name ?? "new", b, deltas, rows);
  const pa = a.metrics.pass_rate ?? null;
  const pb = b.metrics.pass_rate ?? null;
  const counts = { improved: 0, regressed: 0, unchanged: 0 } as Record<string, number>;
  for (const r of rows) counts[r.change] = (counts[r.change] ?? 0) + 1;
  const tone = rec.tone === "SHIP" ? "border-ship/30" : rec.tone === "BLOCK" ? "border-block/30" : rec.tone === "REVIEW" ? "border-review/30" : "border-border";

  return (
    <div className="space-y-3">
      <div className={cn("flex flex-wrap items-center gap-3 rounded-lg border bg-card px-4 py-3", tone)}>
        <DecisionPill decision={b.decision} />
        <p className="min-w-0 flex-1 text-[13.5px]">{rec.text}</p>
        <span className="text-xs text-muted-foreground">rule-based, from the gate</span>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="Overall" bodyClassName="p-0">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th className="px-4 py-2 text-left font-normal" />
                <th className="px-2 py-2 text-right font-normal">{va?.name}</th>
                <th className="px-2 py-2 text-right font-normal">{vb?.name}</th>
                <th className="px-4 py-2 text-right font-normal">Δ</th>
              </tr>
            </thead>
            <tbody className="[&_tr]:border-t [&_tr]:border-border">
              <DeltaRow label="Pass rate" a={pa} b={pb} unit="%" />
              {(["quality", "safety", "latency", "cost", "hearing"] as const).map((k) => (
                <DeltaRow key={k} label={CHECK_NAME[k]} a={a.category_scores?.[k] ?? null} b={b.category_scores?.[k] ?? null} />
              ))}
              <tr>
                <td className="px-4 py-1.5">Verdict</td>
                <td className="px-2 py-1.5 text-right"><DecisionPill decision={a.decision} /></td>
                <td className="px-2 py-1.5 text-right"><DecisionPill decision={b.decision} /></td>
                <td />
              </tr>
            </tbody>
          </table>
        </Panel>
        <Panel title="Per evaluator" bodyClassName="p-0">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th className="px-4 py-2 text-left font-normal" />
                <th className="px-2 py-2 text-right font-normal">{va?.name}</th>
                <th className="px-2 py-2 text-right font-normal">{vb?.name}</th>
                <th className="px-4 py-2 text-right font-normal">Δ</th>
              </tr>
            </thead>
            <tbody className="[&_tr]:border-t [&_tr]:border-border">
              {deltas.map((d) => <DeltaRow key={d.id} label={d.name} a={d.a} b={d.b} />)}
            </tbody>
          </table>
        </Panel>
      </div>

      <Panel
        title="Case by case"
        meta={<span className="tnum"><span className="text-block">{counts.regressed} regressed</span> · <span className="text-ship">{counts.improved} improved</span> · {counts.unchanged} unchanged</span>}
        bodyClassName="p-0"
      >
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th className="px-4 py-2 text-left font-normal">Case</th>
                <th className="px-2 py-2 text-left font-normal">Severity</th>
                <th className="px-2 py-2 text-left font-normal">{va?.name}</th>
                <th className="px-2 py-2 text-left font-normal">{vb?.name}</th>
                <th className="px-4 py-2 text-left font-normal">Change</th>
              </tr>
            </thead>
            <tbody className="[&_tr]:border-t [&_tr]:border-border">
              {rows.map((r) => (
                <tr key={r.case_id} className={cn(r.change === "regressed" && "bg-block/5")}>
                  <td className="max-w-[320px] px-4 py-1.5">
                    <span className="mr-2 font-mono text-xs text-muted-foreground">{r.case_id}</span>
                    <span className="truncate">{r.title}</span>
                  </td>
                  <td className="px-2 py-1.5"><SeverityPill severity={r.severity} /></td>
                  <td className="px-2 py-1.5"><PassMark passed={callPassed(r.a)} /></td>
                  <td className="px-2 py-1.5"><PassMark passed={callPassed(r.b)} /></td>
                  <td className={cn("whitespace-nowrap px-4 py-1.5", r.change === "regressed" ? "text-block" : r.change === "improved" ? "text-ship" : "text-muted-foreground")}>
                    {CHANGE_LABEL[r.change]}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <PromptDiff a={va?.prompt ?? ""} b={vb?.prompt ?? ""} aName={va?.name ?? ""} bName={vb?.name ?? ""} files={`${va?.id ?? ""}.txt → ${vb?.id ?? ""}.txt`} />
    </div>
  );
}

const CHANGE_LABEL = {
  regressed: "Regressed",
  improved: "Improved",
  unchanged: "Unchanged",
  new: "Newly scored",
  missing: "Not scored",
} as const;

function DeltaRow({ label, a, b, unit = "" }: { label: string; a: number | null; b: number | null; unit?: string }) {
  return (
    <tr>
      <td className="px-4 py-1.5">{label}</td>
      <td className="tnum px-2 py-1.5 text-right text-muted-foreground">{a ?? "–"}{a != null ? unit : ""}</td>
      <td className="tnum px-2 py-1.5 text-right">{b ?? "–"}{b != null ? unit : ""}</td>
      <td className="px-4 py-1.5 text-right"><Delta value={a != null && b != null ? round1(b - a) : null} /></td>
    </tr>
  );
}

function PromptDiff({ a, b, aName, bName, files }: { a: string; b: string; aName: string; bName: string; files: string }) {
  const [changedOnly, setChangedOnly] = useState(true);
  const lines = useMemo(() => diffLines(a, b), [a, b]);
  const added = lines.filter((l) => l.kind === "add").length;
  const removed = lines.filter((l) => l.kind === "del").length;
  const shown = changedOnly ? lines.filter((l, i) => l.kind !== "same" || near(lines, i)) : lines;
  return (
    <Panel
      title={<span>Prompt diff <span className="text-xs font-normal text-muted-foreground" title={`Prompt files: ${files}`}>{aName} → {bName}</span></span>}
      meta={
        <span className="flex items-center gap-3">
          <span className="tnum"><span className="text-ship">+{added}</span> <span className="text-block">−{removed}</span></span>
          <label className="flex cursor-pointer items-center gap-1.5">
            <input type="checkbox" checked={changedOnly} onChange={(e) => setChangedOnly(e.target.checked)} className="accent-[var(--primary)]" />
            changes only
          </label>
        </span>
      }
      bodyClassName="p-0"
    >
      <div className="max-h-[480px] overflow-auto py-1 font-mono text-[12px] leading-relaxed">
        {shown.map((l, i) => (
          <div
            key={i}
            className={cn(
              "whitespace-pre-wrap break-words px-4",
              l.kind === "add" && "bg-ship/10 text-foreground",
              l.kind === "del" && "bg-block/10 text-foreground/80 line-through decoration-block/40",
              l.kind === "same" && "text-muted-foreground",
            )}
          >
            <span className="mr-3 select-none text-muted-foreground/70">{l.kind === "add" ? "+" : l.kind === "del" ? "−" : " "}</span>
            {l.text || " "}
          </div>
        ))}
      </div>
    </Panel>
  );
}

function near(lines: { kind: string }[], i: number): boolean {
  for (let d = -2; d <= 2; d++) if (lines[i + d] && lines[i + d].kind !== "same") return true;
  return false;
}
