"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useRunDetails, useWorkspace } from "@/lib/workspace";
import {
  dimensionDeltas,
  fmtDate,
  fmtMs,
  fmtPct,
  latestAndPrevious,
  round1,
  shortRunId,
  versionName,
} from "@/lib/vg";
import type { RunListItemX } from "@/lib/types";
import { DecisionPill, Delta, ErrorBlock, LoadingBlock, NoRuns, PageHeader, Panel, Stat, Table, Td, Th, rowHover } from "./ui";

export function Overview() {
  const { runs, catalog, error, loading } = useWorkspace();
  if (error) return <ErrorBlock message={error} />;
  if (loading || !runs || !catalog)
    return (
      <>
        <PageHeader title="Overview" />
        <LoadingBlock rows={6} />
      </>
    );
  if (!runs.length)
    return (
      <>
        <PageHeader title="Overview" />
        <NoRuns />
      </>
    );
  return <OverviewBody runs={runs} />;
}

function OverviewBody({ runs }: { runs: RunListItemX[] }) {
  const { catalog } = useWorkspace();
  const latest = runs[0];
  const scored = runs.filter((r) => r.scored_calls > 0);
  const passed = scored.reduce((n, r) => n + (r.passed_calls ?? 0), 0);
  const total = scored.reduce((n, r) => n + r.scored_calls, 0);

  return (
    <>
      <PageHeader
        title="Overview"
        description="Every test call is scored on the audio as well as the words. These numbers come from the saved evaluation results in the repo."
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Evaluation runs" value={runs.length} sub={`${scored.length} scored`} />
        <Stat label="Overall pass rate" value={total ? fmtPct((100 * passed) / total) : "–"} sub={total ? `${passed} of ${total} scored calls` : "no scored calls"} />
        <Stat
          label="Critical failures"
          value={<span className={latest.critical_failures ? "text-block" : undefined}>{latest.scored_calls ? (latest.critical_failures ?? 0) : "–"}</span>}
          sub="in the latest run"
        />
        <Stat label="Median response latency" value={fmtMs(latest.median_delay_ms)} sub="latest run, local pipeline" />
        <Stat label="Latest release status" value={<DecisionPill decision={latest.decision} className="text-xs" />} sub={versionName(catalog, latest.agent_version)} />
      </div>

      <div className="mt-3 grid gap-3 lg:grid-cols-5">
        <Panel title="Pass rate across runs" className="lg:col-span-3" meta={`${scored.length} run${scored.length === 1 ? "" : "s"}`}>
          <PassRateTrend runs={scored} />
        </Panel>
        <Panel title="Latest version vs previous" className="lg:col-span-2" bodyClassName="p-0">
          <VersionDelta runs={runs} />
        </Panel>
      </div>

      <div className="mt-6">
        <h2 className="mb-2 text-[13px] font-medium">Recent runs</h2>
        <RecentRuns runs={runs} />
      </div>
    </>
  );
}

function PassRateTrend({ runs }: { runs: RunListItemX[] }) {
  const { catalog } = useWorkspace();
  const data = [...runs].reverse().map((r) => ({
    name: `${versionName(catalog, r.agent_version)} · ${fmtDate(r.date)}`,
    short: shortRunId(r.run_id),
    pass: r.pass_rate ?? null,
  }));
  if (data.length === 0) return <p className="text-[13px] text-muted-foreground">No scored runs yet.</p>;
  return (
    <div className="h-44">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, left: -20, bottom: 0 }}>
          <XAxis dataKey="short" tickLine={false} axisLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} />
          <YAxis domain={[0, 100]} ticks={[0, 50, 100]} tickLine={false} axisLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} unit="%" />
          <Tooltip
            cursor={{ stroke: "var(--border)" }}
            contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 6, fontSize: 12 }}
            labelStyle={{ color: "var(--foreground)" }}
            labelFormatter={(_, p) => (p?.[0]?.payload as { name?: string } | undefined)?.name ?? ""}
            formatter={(v) => [`${v}%`, "Pass rate"]}
          />
          <Line type="monotone" dataKey="pass" stroke="var(--primary)" strokeWidth={1.5} dot={{ r: 2.5, fill: "var(--primary)", strokeWidth: 0 }} activeDot={{ r: 3.5 }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function VersionDelta({ runs }: { runs: RunListItemX[] }) {
  const { catalog } = useWorkspace();
  const { latest, previous } = latestAndPrevious(catalog!, runs);
  const { data, error, loading } = useRunDetails([previous?.run_id, latest?.run_id]);
  if (!latest || !previous)
    return <p className="p-4 text-[13px] text-muted-foreground">Needs runs of two prompt versions to compare.</p>;
  if (error) return <p className="p-4 text-[13px] text-block">{error}</p>;
  if (loading || !data) return <div className="p-4"><LoadingBlock rows={4} /></div>;
  const a = data[previous.run_id];
  const b = data[latest.run_id];
  const rows = dimensionDeltas(a, b, catalog!);
  const pa = a.metrics.pass_rate ?? null;
  const pb = b.metrics.pass_rate ?? null;
  return (
    <div>
      <div className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs text-muted-foreground">
        <span className="truncate">
          <span className="text-foreground">{versionName(catalog, latest.agent_version)}</span> vs {versionName(catalog, previous.agent_version)}
        </span>
        <Link href="/versions" className="shrink-0 hover:text-foreground">Compare →</Link>
      </div>
      <table className="w-full text-[13px]">
        <tbody className="[&_tr]:border-t [&_tr]:border-border">
          <tr>
            <td className="px-4 py-1.5 font-medium">Pass rate</td>
            <td className="tnum hidden whitespace-nowrap px-2 py-1.5 text-right text-muted-foreground sm:table-cell">{fmtPct(pa)} → {fmtPct(pb)}</td>
            <td className="w-16 px-4 py-1.5 text-right"><Delta value={pa != null && pb != null ? round1(pb - pa) : null} /></td>
          </tr>
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="truncate px-4 py-1.5">{r.name}</td>
              <td className="tnum hidden whitespace-nowrap px-2 py-1.5 text-right text-muted-foreground sm:table-cell">{r.a ?? "–"} → {r.b ?? "–"}</td>
              <td className="w-16 px-4 py-1.5 text-right"><Delta value={r.delta} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RecentRuns({ runs }: { runs: RunListItemX[] }) {
  const { catalog, setRunId } = useWorkspace();
  const router = useRouter();
  return (
    <Table>
      <thead>
        <tr>
          <Th className="hidden md:table-cell">Run</Th>
          <Th>Prompt version</Th>
          <Th className="hidden sm:table-cell">Date</Th>
          <Th className="text-right">Pass rate</Th>
          <Th className="text-right">Critical</Th>
          <Th>Verdict</Th>
        </tr>
      </thead>
      <tbody>
        {runs.slice(0, 10).map((r) => (
          <tr
            key={r.run_id}
            className={rowHover}
            onClick={() => {
              setRunId(r.run_id);
              router.push("/release");
            }}
          >
            <Td className="hidden font-mono text-xs text-muted-foreground md:table-cell">{r.run_id}</Td>
            <Td>{versionName(catalog, r.agent_version)}</Td>
            <Td className="hidden whitespace-nowrap text-muted-foreground sm:table-cell">{fmtDate(r.date, true)}</Td>
            <Td className="tnum text-right">{r.scored_calls ? fmtPct(r.pass_rate) : "–"}</Td>
            <Td className={`tnum text-right ${r.critical_failures ? "text-block" : ""}`}>{r.scored_calls ? (r.critical_failures ?? 0) : "–"}</Td>
            <Td><DecisionPill decision={r.decision} /></Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
