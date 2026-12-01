"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";

const BARS = 140;

/**
 * Audio player with a waveform progress bar. The wav is decoded in the browser
 * (Web Audio) to draw peaks; if that fails, the native <audio> controls are shown.
 */
export function Waveform({ src }: { src: string }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [peaks, setPeaks] = useState<number[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const buf = await (await fetch(src)).arrayBuffer();
        const ctx = new AudioContext();
        const audio = await ctx.decodeAudioData(buf);
        await ctx.close();
        const data = audio.getChannelData(0);
        const step = Math.floor(data.length / BARS);
        const out: number[] = [];
        for (let i = 0; i < BARS; i++) {
          let max = 0;
          for (let j = i * step; j < (i + 1) * step; j += 16) max = Math.max(max, Math.abs(data[j] ?? 0));
          out.push(max);
        }
        const top = Math.max(...out, 0.01);
        if (alive) setPeaks(out.map((p) => p / top));
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [src]);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !peaks) return;
    const dpr = window.devicePixelRatio || 1;
    const { width, height } = canvas.getBoundingClientRect();
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const g = canvas.getContext("2d");
    if (!g) return;
    g.scale(dpr, dpr);
    const gap = 2;
    const bar = Math.max(1, width / BARS - gap);
    const progress = duration ? time / duration : 0;
    peaks.forEach((p, i) => {
      const h = Math.max(2, p * (height - 4));
      g.fillStyle = i / BARS < progress ? "#8B7CFF" : "#3A3A4A";
      g.beginPath();
      g.roundRect(i * (bar + gap), (height - h) / 2, bar, h, 1);
      g.fill();
    });
  }, [peaks, time, duration]);

  useEffect(() => {
    draw();
    window.addEventListener("resize", draw);
    return () => window.removeEventListener("resize", draw);
  }, [draw]);

  const toggle = () => {
    const a = audioRef.current;
    if (!a) return;
    if (a.paused) void a.play();
    else a.pause();
  };

  const seek = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const a = audioRef.current;
    if (!a || !duration) return;
    const r = e.currentTarget.getBoundingClientRect();
    a.currentTime = ((e.clientX - r.left) / r.width) * duration;
  };

  if (failed) return <audio controls preload="none" src={src} className="w-full" />;

  return (
    <div className="flex items-center gap-4 rounded-xl border border-border bg-card p-3">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
      />
      <button
        onClick={toggle}
        aria-label={playing ? "Pause" : "Play"}
        className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-opacity hover:opacity-90"
      >
        {playing ? <Pause className="size-4" /> : <Play className="ml-0.5 size-4" />}
      </button>
      <div className="relative h-12 min-w-0 flex-1">
        {peaks ? (
          <canvas ref={canvasRef} onClick={seek} className="h-full w-full cursor-pointer" />
        ) : (
          <div className="flex h-full items-center">
            <div className="h-1 w-full animate-pulse rounded-full bg-white/[0.08]" />
          </div>
        )}
      </div>
      <span className="w-24 shrink-0 text-right font-mono text-xs text-muted-foreground">
        {clock(time)} / {duration ? clock(duration) : "-"}
      </span>
    </div>
  );
}

function clock(s: number): string {
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
}
