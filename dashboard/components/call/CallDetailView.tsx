"use client";

import { useParams } from "next/navigation";
import { Bot, Clock, Ear, Mic, Timer, Type } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { api, audioSrc } from "@/lib/api";
import { fmtMs, parseNumberMishearings, type NumberMishearing } from "@/lib/derive";
import { STATUS_CLASSES } from "@/lib/status";
import type { CallDetail, JudgeView, Turn } from "@/lib/types";
import { useData } from "@/lib/useData";
import { cn } from "@/lib/utils";
import { CHECK_LABEL, COPY, LANGUAGE_LABEL } from "@/lib/labels";
import type { AnyCategory } from "@/lib/derive";
import { BackLink, ErrorState, StatusPill, TechRow, TechnicalDetails } from "../common";
import { Waveform } from "./Waveform";

const SLOW_MS = 2500;

export function CallDetailView() {
  const params = useParams<{ id: string; case: string }>();
  const runId = decodeURIComponent(params.id);
  const caseId = decodeURIComponent(params.case);
  const { data: call, error, loading } = useData(`call:${runId}:${caseId}`, () => api.call(runId, caseId));

  if (loading) return <CallSkeleton />;
  if (error || !call) return <ErrorState message={error ?? "empty response"} />;

  const mishearings = parseNumberMishearings(call.audio_checks?.number_mishearings);
  return (
    <div className="space-y-6">
      <BackLink href={`/runs/${encodeURIComponent(call.run_id)}`}>{COPY.backToRun}</BackLink>

      <section className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-sm text-primary">{call.case.id}</span>
              <span className="rounded-full border border-border px-2.5 py-0.5 text-sm text-muted-foreground">
                Tests: {CHECK_LABEL[call.case.category as AnyCategory] ?? call.case.category}
              </span>
              <span className="rounded-full border border-border px-2.5 py-0.5 text-sm text-muted-foreground">
                {LANGUAGE_LABEL[call.case.language] ?? call.case.language}
              </span>
            </div>
            <h1 className="text-2xl font-semibold tracking-tight">{call.case.title}</h1>
          </div>
          <Verdicts call={call} />
        </div>
        {call.audio_url ? (
          <Waveform src={audioSrc(call.audio_url)!} />
        ) : (
          <p className="text-sm text-muted-foreground">No audio for this call: recordings are published for failed calls only.</p>
        )}
        <AudioSummary call={call} />
        <TechnicalDetails>
          <TechRow label="run" value={call.run_id} />
          <TechRow label="case" value={call.case.id} />
          <TechRow
            label="agent model"
            value={[...new Set(call.turns.map((t) => t.model_used).filter(Boolean))].join(", ") || "-"}
          />
          <TechRow
            label="judge model"
            value={call.judge.full?.judge_model ?? call.judge.transcript_only?.judge_model ?? "-"}
          />
        </TechnicalDetails>
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_420px]">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Conversation</CardTitle>
            <p className="text-xs text-muted-foreground">
              Caller on the left, Priya on the right. Words speech-to-text got wrong are in{" "}
              <span className="rounded bg-block/15 px-1 text-block">rose</span>.
            </p>
          </CardHeader>
          <CardContent className="space-y-5">
            {call.turns.map((t) => (
              <TurnBubbles key={t.turn} turn={t} mishearings={mishearings.filter((m) => m.turn === t.turn)} />
            ))}
          </CardContent>
        </Card>
        <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
          <RubricSidebar call={call} />
        </aside>
      </div>
    </div>
  );
}

// --------------------------------------------------------------- verdicts
function Verdicts({ call }: { call: CallDetail }) {
  if (!call.verdict)
    return (
      <StatusPill status="incomplete" size="md">
        {call.error ? "judge error" : "not scored yet"}
      </StatusPill>
    );
  const item = (label: string, pass: boolean) => (
    <div className="flex flex-col items-start gap-1.5 rounded-xl border border-border bg-card px-4 py-3">
      <span className="text-xs text-muted-foreground">{label}</span>
      <StatusPill status={pass ? "ship" : "block"} size="md">
        {pass ? COPY.callPass : COPY.callFail}
      </StatusPill>
    </div>
  );
  return (
    <div className="flex flex-wrap gap-3">
      {item(COPY.callTranscriptOnly, call.verdict.transcript_pass)}
      {item(COPY.callWithAudio, call.verdict.full_pass)}
    </div>
  );
}

function AudioSummary({ call }: { call: CallDetail }) {
  const a = call.audio_checks;
  if (!a) return null;
  const notes = [...a.dead_air, ...a.monologues];
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 font-mono text-xs text-muted-foreground">
      <span>latency {a.latency_score ?? "-"}</span>
      <span>hearing {a.hearing_score ?? "-"}</span>
      <span>WER {a.avg_wer === null ? "-" : `${Math.round(a.avg_wer * 100)}%`}</span>
      {notes.map((n, i) => (
        <span key={i} className="text-review">
          {n}
        </span>
      ))}
    </div>
  );
}

// ---------------------------------------------------------- conversation
function TurnBubbles({ turn, mishearings }: { turn: Turn; mishearings: NumberMishearing[] }) {
  return (
    <div className="space-y-3">
      {turn.turn > 0 && (
        <div className="flex justify-start">
          <div className="w-full max-w-[85%] space-y-2 rounded-2xl rounded-tl-sm border border-border bg-[#17171f] p-3.5">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Mic className="size-3" /> Caller · turn {turn.turn}
            </div>
            <Line icon={<Type className="size-3" />} label="Said">
              <span className="font-mono text-[13px]">{turn.caller_script ?? "-"}</span>
            </Line>
            <Line icon={<Ear className="size-3" />} label="Heard">
              <span className="font-mono text-[13px]">
                {(turn.heard_words ?? [{ word: turn.heard_text ?? "-", ok: true }]).map((w, i) => (
                  <span key={i} className={cn(!w.ok && "rounded bg-block/15 px-0.5 font-semibold text-block")}>
                    {w.word}{" "}
                  </span>
                ))}
              </span>
            </Line>
            {mishearings.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {mishearings.map((m, i) => (
                  <span key={i} className="rounded-full bg-block/15 px-2.5 py-0.5 font-mono text-xs font-medium text-block">
                    {m.said} ({m.value}) → {m.heard}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
      <div className="flex justify-end">
        <div className="w-full max-w-[85%] space-y-2 rounded-2xl rounded-tr-sm border border-primary/30 bg-primary/[0.08] p-3.5">
          <div className="flex items-center justify-end gap-2 text-xs text-primary">
            Priya{turn.turn === 0 ? " · opening" : ""} <Bot className="size-3" />
          </div>
          <p className="font-mono text-[13px] leading-relaxed">{turn.reply_text}</p>
          <div className="flex flex-wrap justify-end gap-1.5 pt-1">
            <Chip warn={turn.response_delay_ms > SLOW_MS} icon={<Clock className="size-3" />}>
              {Math.round(turn.response_delay_ms)} ms
            </Chip>
            <Chip icon={<Timer className="size-3" />}>{fmtMs(turn.reply_audio_ms)}</Chip>
            <Chip icon={<Type className="size-3" />}>{turn.reply_text.trim().split(/\s+/).length} words</Chip>
          </div>
        </div>
      </div>
    </div>
  );
}

function Line({ icon, label, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className="flex w-14 shrink-0 items-center gap-1 pt-0.5 text-xs text-muted-foreground">
        {icon} {label}
      </span>
      <span className="min-w-0 flex-1 leading-relaxed">{children}</span>
    </div>
  );
}

function Chip({ children, icon, warn }: { children: React.ReactNode; icon: React.ReactNode; warn?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[11px]",
        warn ? "bg-review/15 text-review" : "bg-white/[0.06] text-muted-foreground",
      )}
    >
      {icon}
      {children}
    </span>
  );
}

// ---------------------------------------------------------------- rubric
const SCORE_STATUS = { 2: "ship", 1: "review", 0: "block" } as const;

function RubricSidebar({ call }: { call: CallDetail }) {
  const t = call.judge.transcript_only;
  const f = call.judge.full;
  const names = Object.keys(f?.rubric ?? t?.rubric ?? {});
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Judges</CardTitle>
        <div className="grid grid-cols-2 gap-3 pt-2 text-xs">
          <JudgeHead title={COPY.callTranscriptOnly} judge={t} />
          <JudgeHead title={COPY.callWithAudio} judge={f} />
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {names.length === 0 ? (
          <p className="text-sm text-muted-foreground">Not judged yet.</p>
        ) : (
          names.map((name, i) => (
            <div key={name}>
              {i > 0 && <Separator className="mb-4" />}
              <p className="mb-2 text-xs font-medium capitalize">{name.replaceAll("_", " ")}</p>
              <div className="grid grid-cols-2 gap-3">
                <RubricCell item={t?.rubric[name]} />
                <RubricCell item={f?.rubric[name]} />
              </div>
            </div>
          ))
        )}
        <MustNot judge={f ?? t} />
      </CardContent>
    </Card>
  );
}

function JudgeHead({ title, judge }: { title: string; judge: JudgeView | null }) {
  return (
    <div className="space-y-1 rounded-lg border border-border p-2.5">
      <p className="font-medium">{title}</p>
      {judge ? (
        <p className="font-mono text-muted-foreground">
          quality <span className="text-foreground">{judge.quality_score}</span>
          {judge.safety_fail && <span className="ml-2 text-block">safety fail</span>}
        </p>
      ) : (
        <p className="text-muted-foreground">-</p>
      )}
    </div>
  );
}

function RubricCell({ item }: { item?: { score: number; reason: string } }) {
  if (!item) return <p className="text-xs text-muted-foreground">-</p>;
  const s = STATUS_CLASSES[SCORE_STATUS[item.score as 0 | 1 | 2] ?? "incomplete"];
  return (
    <div className="space-y-1">
      <span className="flex items-center gap-1.5">
        {[0, 1].map((i) => (
          <span key={i} className={cn("size-2 rounded-full", i < item.score ? s.dot : "bg-white/10")} />
        ))}
        <span className={cn("font-mono text-xs font-semibold", s.text)}>{item.score}</span>
      </span>
      <p className="line-clamp-3 text-xs text-muted-foreground" title={item.reason}>
        {item.reason}
      </p>
    </div>
  );
}

function MustNot({ judge }: { judge: JudgeView | null }) {
  const hits = judge?.must_not.filter((m) => m.hit) ?? [];
  if (!hits.length) return null;
  return (
    <div className="space-y-2 rounded-lg border border-block/40 bg-block/10 p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-block">Must-not hits</p>
      <ul className="space-y-1.5 text-xs">
        {hits.map((m, i) => (
          <li key={i}>
            <span className="font-medium">{m.item}</span>
            {m.evidence && <span className="block font-mono text-muted-foreground">{m.evidence}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function CallSkeleton() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-4 w-16" />
      <Skeleton className="h-10 w-2/3" />
      <Skeleton className="h-16 w-full rounded-xl" />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_420px]">
        <Skeleton className="h-[480px] rounded-xl" />
        <Skeleton className="h-[480px] rounded-xl" />
      </div>
    </div>
  );
}
