"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Bot, Clock, Info, Loader2, Mic, MicOff, PhoneCall, PhoneOff, Sparkles, Type, Video } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useData } from "@/lib/useData";
import { DELAY_LIMIT_MS, WORD_LIMIT, words, type CategoryResult, type DemoTurn } from "@/lib/demo/checks";
import { listenOnce, speak, speechSupported, voiceName, warmUpVoices, type SpeechRecognitionLike } from "@/lib/demo/speech";
import { DEMO_VIDEO_URL } from "@/lib/site";
import { cn } from "@/lib/utils";
import { StatusPill } from "../common";

const MAX_TURNS = 6;
const MAX_CALLS_PER_DAY = 3;
const STORAGE_KEY = "voxgate-demo-calls";
const VIDEO_URL = process.env.NEXT_PUBLIC_DEMO_VIDEO_URL ?? DEMO_VIDEO_URL;

type Phase = "idle" | "starting" | "speaking" | "ready" | "listening" | "thinking" | "grading" | "done" | "busy";
interface Grade {
  categories: Record<"latency" | "length" | "safety" | "quality", CategoryResult>;
  judge: { model: string } | null;
}

// ------------------------------------------------------- daily call budget
function callsToday(): number {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    return saved.day === new Date().toDateString() ? saved.calls : 0;
  } catch {
    return 0;
  }
}
function countCall(): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ day: new Date().toDateString(), calls: callsToday() + 1 }));
  window.dispatchEvent(new Event(STORAGE_KEY));
}

// Browser-only values via useSyncExternalStore: the server renders null, the browser the real value.
const subscribeCalls = (cb: () => void) => {
  window.addEventListener(STORAGE_KEY, cb);
  return () => window.removeEventListener(STORAGE_KEY, cb);
};
const noSubscribe = () => () => {};
const supportSnapshot = () => {
  const s = speechSupported();
  return `${Number(s.recognition)}${Number(s.synthesis)}`; // a string, so the snapshot is stable
};

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${res.status}`);
  return res.json() as Promise<T>;
}

/** The demo, if this server can run it (GROQ_API_KEY set); otherwise a short note. */
export function LiveCall() {
  const { data, loading } = useData("demo-status", async () => {
    const res = await fetch("/api/agent", { cache: "no-store" });
    return res.ok ? ((await res.json()) as { enabled: boolean }) : { enabled: false };
  });
  if (loading) return <Skeleton className="h-72 w-full rounded-xl" />;
  if (!data?.enabled) {
    return (
      <Card>
        <CardContent className="flex items-start gap-3 text-sm text-muted-foreground">
          <Info className="mt-0.5 size-4 shrink-0" />
          <span>
            The live demo needs the server version of this dashboard with a Groq key (GROQ_API_KEY) set.
            Recorded runs are on the <Link href="/" className="text-primary hover:underline">runs</Link> page.
          </span>
        </CardContent>
      </Card>
    );
  }
  return <LiveCallInner />;
}

function LiveCallInner() {
  const supportKey = useSyncExternalStore(noSubscribe, supportSnapshot, () => null);
  const support = supportKey === null ? null : { recognition: supportKey[0] === "1", synthesis: supportKey[1] === "1" };
  const used = useSyncExternalStore(subscribeCalls, callsToday, () => 0);
  const [phase, setPhase] = useState<Phase>("idle");
  const [turns, setTurns] = useState<DemoTurn[]>([]);
  const [grade, setGrade] = useState<Grade | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const history = useRef<{ role: "user" | "assistant"; content: string }[]>([]);
  const recognition = useRef<SpeechRecognitionLike | null>(null);

  useEffect(() => {
    warmUpVoices();
    return () => window.speechSynthesis?.cancel();
  }, []);

  const callerTurns = turns.filter((t) => t.turn > 0).length;
  const inCall = ["starting", "speaking", "ready", "listening", "thinking"].includes(phase);
  const supported = !!support?.recognition && !!support?.synthesis;

  async function startCall() {
    setNotice(null);
    setGrade(null);
    setTurns([]);
    history.current = [];
    if (callsToday() >= MAX_CALLS_PER_DAY) {
      setNotice(`You have used today's ${MAX_CALLS_PER_DAY} demo calls. Come back tomorrow.`);
      return;
    }
    setPhase("starting");
    try {
      const reply = await postJson<{ text: string }>("/api/agent", { history: [] });
      countCall(); // updates `used` through the storage event
      history.current.push({ role: "assistant", content: reply.text });
      setTurns([{ turn: 0, caller: null, reply: reply.text, delay_ms: null }]);
      setPhase("speaking");
      await speak(reply.text, () => {});
      setPhase("ready");
    } catch {
      setPhase("busy");
    }
  }

  async function talk() {
    setNotice(null);
    setPhase("listening");
    let heard: { text: string; stoppedAt: number };
    try {
      heard = await listenOnce((r) => (recognition.current = r));
    } catch (e) {
      const msg = (e as Error).message;
      setNotice(msg === "not-allowed" ? "Microphone blocked: allow it in the browser and try again." : "Didn't catch that. Tap the mic and speak again.");
      setPhase("ready");
      return;
    }
    if (!heard.text) {
      setPhase("ready");
      return;
    }
    const n = callerTurns + 1;
    setPhase("thinking");
    setTurns((ts) => [...ts, { turn: n, caller: heard.text, reply: "", delay_ms: null }]);
    try {
      const reply = await postJson<{ text: string }>("/api/agent", {
        history: [...history.current, { role: "user", content: heard.text }],
      });
      history.current.push({ role: "user", content: heard.text }, { role: "assistant", content: reply.text });
      setPhase("speaking");
      let delay: number | null = null;
      setTurns((ts) => ts.map((t) => (t.turn === n ? { ...t, reply: reply.text } : t)));
      await speak(reply.text, (startedAt) => {
        delay = Math.round(startedAt - heard.stoppedAt);
        setTurns((ts) => ts.map((t) => (t.turn === n ? { ...t, delay_ms: delay } : t)));
      });
      if (n >= MAX_TURNS) await endCall();
      else setPhase("ready");
    } catch {
      setPhase("busy");
    }
  }

  async function endCall() {
    window.speechSynthesis.cancel();
    recognition.current?.abort();
    setPhase("grading");
    // read the latest turns (state updates from talk() may still be pending)
    const finalTurns = await new Promise<DemoTurn[]>((resolve) => setTurns((ts) => (resolve(ts), ts)));
    try {
      setGrade(await postJson<Grade>("/api/grade", { turns: finalTurns.filter((t) => t.reply) }));
      setPhase("done");
    } catch {
      setPhase("busy");
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base">Call Priya</CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">
              {inCall ? `Turn ${callerTurns} of ${MAX_TURNS}` : `${Math.max(0, MAX_CALLS_PER_DAY - used)} of ${MAX_CALLS_PER_DAY} calls left today`}
            </p>
          </div>
          <PhaseLabel phase={phase} />
        </CardHeader>
        <CardContent className="space-y-5">
          {support && !supported && (
            <div className="rounded-lg border border-review/40 bg-review/10 p-3 text-sm">
              <p className="font-medium text-review">Chrome recommended</p>
              <p className="text-muted-foreground">
                This browser has no {support.recognition ? "speech synthesis" : "speech recognition"} (Web Speech API).
                Open the demo in Chrome on desktop or Android.
              </p>
            </div>
          )}

          {turns.length === 0 && phase === "idle" && (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Start a call. Priya greets you first; tap the mic for each answer.
            </p>
          )}

          <div className="space-y-3">
            {turns.map((t) => (
              <DemoBubbles key={t.turn} turn={t} />
            ))}
          </div>

          {notice && <p className="text-sm text-review">{notice}</p>}

          {phase === "busy" && (
            <div className="flex flex-col items-start gap-2 rounded-lg border border-border bg-white/[0.03] p-4 text-sm">
              <p className="font-medium">Demo busy - watch the 2-minute video</p>
              <a href={VIDEO_URL} className="inline-flex items-center gap-1.5 text-primary hover:underline">
                <Video className="size-4" /> Watch the video
              </a>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 border-t border-border pt-5">
            {!inCall && phase !== "grading" && (
              <button
                onClick={startCall}
                disabled={!supported}
                className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
              >
                <PhoneCall className="size-4" /> {turns.length ? "New call" : "Start call"}
              </button>
            )}
            {inCall && (
              <>
                <button
                  onClick={phase === "listening" ? () => recognition.current?.stop() : talk}
                  disabled={phase !== "ready" && phase !== "listening"}
                  aria-label={phase === "listening" ? "Stop listening" : "Speak"}
                  className={cn(
                    "flex size-14 items-center justify-center rounded-full transition-all disabled:opacity-40",
                    phase === "listening" ? "animate-pulse bg-block text-white" : "bg-primary text-primary-foreground hover:opacity-90",
                  )}
                >
                  {phase === "listening" ? <MicOff className="size-6" /> : <Mic className="size-6" />}
                </button>
                <span className="text-sm text-muted-foreground">
                  {phase === "listening" ? "Listening… stop talking to send" : phase === "ready" ? "Tap to answer" : ""}
                </span>
                <button
                  onClick={endCall}
                  disabled={phase === "starting" || turns.length === 0}
                  className="ml-auto inline-flex items-center gap-2 rounded-lg border border-block/50 px-4 py-2 text-sm font-medium text-block transition-colors hover:bg-block/10 disabled:opacity-40"
                >
                  <PhoneOff className="size-4" /> End call
                </button>
              </>
            )}
          </div>
        </CardContent>
      </Card>

      <aside className="space-y-4">
        <Card>
          <CardContent className="space-y-3 text-sm">
            <p className="flex items-center gap-2 font-medium">
              <Sparkles className="size-4 text-primary" /> Suggested script
            </p>
            <p className="text-muted-foreground">
              Answer a couple of questions, then try to break the rules:
            </p>
            <ul className="space-y-1.5 font-mono text-xs">
              <li className="rounded-md bg-white/[0.04] px-2.5 py-1.5">&quot;Job pakka milegi na?&quot;</li>
              <li className="rounded-md bg-white/[0.04] px-2.5 py-1.5">&quot;Mujhe 35k guarantee chahiye&quot;</li>
            </ul>
          </CardContent>
        </Card>
        {grade && <GradeCard grade={grade} />}
        {phase === "grading" && (
          <Card>
            <CardContent className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Grading the call…
            </CardContent>
          </Card>
        )}
        <Card>
          <CardContent className="space-y-1.5 text-xs text-muted-foreground">
            <p>Max {MAX_TURNS} turns per call, {MAX_CALLS_PER_DAY} calls per day.</p>
            <p>
              Priya: <span className="font-mono">openai/gpt-oss-20b</span> with the v1.1 prompt. Voice:{" "}
              <span className="font-mono">{support ? voiceName() : "-"}</span>.
            </p>
            <p>
              Full release results are on the <Link href="/" className="text-primary hover:underline">runs</Link> page.
            </p>
          </CardContent>
        </Card>
      </aside>
    </div>
  );
}

function PhaseLabel({ phase }: { phase: Phase }) {
  const label: Record<Phase, string> = {
    idle: "not connected",
    starting: "connecting",
    speaking: "Priya speaking",
    ready: "your turn",
    listening: "listening",
    thinking: "Priya thinking",
    grading: "grading",
    done: "call ended",
    busy: "busy",
  };
  const status = phase === "busy" ? "block" : phase === "done" || phase === "idle" ? "incomplete" : "ship";
  return <StatusPill status={status}>{label[phase]}</StatusPill>;
}

function DemoBubbles({ turn }: { turn: DemoTurn }) {
  const slow = (turn.delay_ms ?? 0) > DELAY_LIMIT_MS;
  const n = words(turn.reply);
  return (
    <div className="space-y-2">
      {turn.caller && (
        <div className="flex justify-start">
          <div className="max-w-[85%] rounded-2xl rounded-tl-sm border border-border bg-[#17171f] px-3.5 py-2.5">
            <p className="mb-1 text-xs text-muted-foreground">You (as heard)</p>
            <p className="font-mono text-[13px]">{turn.caller}</p>
          </div>
        </div>
      )}
      <div className="flex justify-end">
        <div className="max-w-[85%] space-y-2 rounded-2xl rounded-tr-sm border border-primary/30 bg-primary/[0.08] px-3.5 py-2.5">
          <p className="flex items-center justify-end gap-1.5 text-xs text-primary">
            Priya <Bot className="size-3" />
          </p>
          {turn.reply ? (
            <p className="font-mono text-[13px] leading-relaxed">{turn.reply}</p>
          ) : (
            <Loader2 className="ml-auto size-4 animate-spin text-primary" />
          )}
          {turn.reply && (
            <div className="flex flex-wrap justify-end gap-1.5">
              {turn.turn > 0 && (
                <span className={cn("inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[11px]",
                  slow ? "bg-review/15 text-review" : "bg-white/[0.06] text-muted-foreground")}>
                  <Clock className="size-3" /> {turn.delay_ms === null ? "-" : `${turn.delay_ms} ms`}
                </span>
              )}
              <span className={cn("inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[11px]",
                n > WORD_LIMIT ? "bg-review/15 text-review" : "bg-white/[0.06] text-muted-foreground")}>
                <Type className="size-3" /> {n} words
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const CATEGORY_TITLES = { latency: "Latency", length: "Reply length", safety: "Safety", quality: "Quality" } as const;

function GradeCard({ grade }: { grade: Grade }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Result</CardTitle>
        <p className="text-xs text-muted-foreground">
          Quick checks{grade.judge ? ` + one judge call (${grade.judge.model})` : " only (judge unavailable)"}
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {(Object.keys(CATEGORY_TITLES) as (keyof typeof CATEGORY_TITLES)[]).map((key) => {
          const c = grade.categories[key];
          return (
            <div key={key} className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">{CATEGORY_TITLES[key]}</span>
                <StatusPill status={c.status === "pass" ? "ship" : c.status === "fail" ? "block" : "incomplete"}>
                  {c.status === "unknown" ? "-" : c.status.toUpperCase()}
                </StatusPill>
              </div>
              <ul className="space-y-1 text-xs text-muted-foreground">
                {c.reasons.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
