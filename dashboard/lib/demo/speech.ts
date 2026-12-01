"use client";

// Browser speech for the live demo: Web Speech API recognition + speechSynthesis.

interface SpeechRecognitionResultLike {
  0: { transcript: string };
  isFinal: boolean;
}
interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}
export interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onspeechend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => SpeechRecognitionLike;

export function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function speechSupported(): { recognition: boolean; synthesis: boolean } {
  return {
    recognition: !!recognitionCtor(),
    synthesis: typeof window !== "undefined" && "speechSynthesis" in window,
  };
}

/**
 * Listen once (hi-IN, final results only). Resolves with the text and the time the
 * caller stopped speaking (performance.now()), or rejects on error / no speech.
 */
export function listenOnce(onStart?: (r: SpeechRecognitionLike) => void): Promise<{ text: string; stoppedAt: number }> {
  const Ctor = recognitionCtor();
  if (!Ctor) return Promise.reject(new Error("unsupported"));
  return new Promise((resolve, reject) => {
    const rec = new Ctor();
    rec.lang = "hi-IN";
    rec.interimResults = false;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    let stoppedAt: number | null = null;
    let done = false;
    rec.onspeechend = () => {
      stoppedAt = performance.now();
    };
    rec.onresult = (e) => {
      const r = e.results[e.results.length - 1];
      done = true;
      resolve({ text: r[0].transcript.trim(), stoppedAt: stoppedAt ?? performance.now() });
    };
    rec.onerror = (e) => {
      done = true;
      reject(new Error(e.error));
    };
    rec.onend = () => {
      if (!done) reject(new Error("no-speech"));
    };
    onStart?.(rec);
    rec.start();
  });
}

let cachedVoice: SpeechSynthesisVoice | null | undefined;

function pickVoice(): SpeechSynthesisVoice | null {
  if (cachedVoice !== undefined && cachedVoice !== null) return cachedVoice;
  const voices = window.speechSynthesis.getVoices();
  cachedVoice =
    voices.find((v) => v.lang === "hi-IN") ??
    voices.find((v) => v.lang.toLowerCase().startsWith("hi")) ??
    voices.find((v) => v.lang.endsWith("-IN")) ??
    voices[0] ??
    null;
  return cachedVoice;
}

/** Load the voice list early (Chrome fills it asynchronously). */
export function warmUpVoices(): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  pickVoice();
  window.speechSynthesis.onvoiceschanged = () => {
    cachedVoice = undefined;
    pickVoice();
  };
}

export function voiceName(): string {
  const v = typeof window !== "undefined" && "speechSynthesis" in window ? pickVoice() : null;
  return v ? `${v.name} (${v.lang})` : "browser default";
}

/** Speak text. onStart fires when audio actually starts; resolves when it ends. */
export function speak(text: string, onStart: (at: number) => void): Promise<void> {
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text);
    const voice = pickVoice();
    u.lang = voice?.lang ?? "hi-IN";
    if (voice) u.voice = voice;
    u.onstart = () => onStart(performance.now());
    u.onend = () => resolve();
    u.onerror = () => resolve();
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  });
}
