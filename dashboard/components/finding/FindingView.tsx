"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { FileText } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { parseFindingStats } from "@/lib/derive";
import type { Finding, RunListItem } from "@/lib/types";
import { useData } from "@/lib/useData";
import { cn } from "@/lib/utils";
import { humanizeRunIds, versionName } from "@/lib/labels";
import { DecisionBadge, ErrorState } from "../common";

/** ?id=<run> shows that run's finding; otherwise the newest run that has one. */
async function loadFinding(id: string | null): Promise<{ runs: RunListItem[]; finding: Finding | null }> {
  const runs = (await api.runs()).filter((r) => !/^[._]/.test(r.run_id));
  if (id) return { runs, finding: await api.finding(id) };
  for (const run of runs) {
    const f = await api.finding(run.run_id).catch(() => null);
    if (f?.markdown) return { runs, finding: f };
  }
  return { runs, finding: null };
}

export function FindingView() {
  const id = useSearchParams().get("id");
  const { data, error, loading } = useData(`finding:${id ?? "latest"}`, () => loadFinding(id));

  if (loading) return <FindingSkeleton />;
  if (error || !data) return <ErrorState message={error ?? "empty response"} />;

  const { runs, finding } = data;
  const current = finding?.run_id ?? id;
  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight">Finding</h1>
        <p className="max-w-3xl text-lg text-muted-foreground">
          What an AI reviewer that only reads the transcript would have missed, and what checking the audio caught.
        </p>
        <div className="flex flex-wrap gap-2">
          {runs.map((r) => (
            <Link
              key={r.run_id}
              href={`/finding?id=${encodeURIComponent(r.run_id)}`}
              className={cn(
                "flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm transition-colors",
                r.run_id === current ? "border-primary/50 bg-primary/10" : "border-border hover:bg-white/[0.02]",
              )}
            >
              <DecisionBadge decision={r.decision} />
              <span>{versionName(r.agent_version)}</span>
            </Link>
          ))}
        </div>
      </div>

      {!finding?.markdown ? (
        <Card>
          <CardContent className="flex items-start gap-3 text-sm text-muted-foreground">
            <FileText className="mt-0.5 size-4 shrink-0" />
            <p>
              No finding {current ? "for this run " : ""}yet. Score the run, then write it with{" "}
              <code className="font-mono text-foreground">python scripts/finding.py --run {current ?? "<run_id>"}</code>.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          <Stats markdown={finding.markdown} />
          <Card>
            <CardContent className="p-6 sm:p-8">
              <article className="prose prose-invert max-w-none prose-headings:tracking-tight prose-h1:text-2xl prose-h2:text-lg prose-a:text-primary prose-strong:text-foreground prose-code:font-mono prose-code:before:content-none prose-code:after:content-none prose-li:my-1">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{humanizeRunIds(finding.markdown)}</ReactMarkdown>
              </article>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

function Stats({ markdown }: { markdown: string }) {
  const s = parseFindingStats(markdown);
  const items = [
    { label: "Calls scored", value: s.scored },
    { label: "Looked fine in the transcript", value: s.passedByTranscript },
    { label: "Of those, failed once the audio was checked", value: s.missed, accent: true },
    { label: "Transcript-only reviewer agrees with a human", value: s.agreementTranscript === "-" ? "-" : `${s.agreementTranscript}%` },
    { label: "Voxgate agrees with a human", value: s.agreementFull === "-" ? "-" : `${s.agreementFull}%` },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {items.map((it) => (
        <Card key={it.label} className={cn(it.accent && "border-primary/40 bg-primary/[0.07]")}>
          <CardContent className="space-y-1 p-4">
            <p className={cn("font-mono text-3xl font-semibold", it.accent ? "text-primary" : "", it.value === "-" && "text-muted-foreground")}>
              {it.value}
            </p>
            <p className="text-sm text-muted-foreground">{it.label}</p>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function FindingSkeleton() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-8 w-40" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-24 rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-96 w-full rounded-xl" />
    </div>
  );
}
