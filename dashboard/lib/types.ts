// Shapes returned by the Voxgate API (api/data.py) and the static export.

export type Decision = "SHIP" | "REVIEW" | "BLOCK" | "INCOMPLETE" | "MISSING" | "UNKNOWN";
export const CATEGORIES = ["quality", "safety", "latency", "cost"] as const;
export type Category = (typeof CATEGORIES)[number];
export type Scores = Record<Category | "hearing", number | null>;

export interface RunListItem {
  run_id: string;
  agent_version: string;
  date: string;
  finished_at: string | null;
  git_commit: string | null;
  n_cases: number;
  decision: Decision;
  decision_label?: string;
  comparable?: boolean;
  scored_calls: number;
  unscored_calls: number;
  category_scores: Scores | null;
}

export interface Reason {
  severity: "BLOCK" | "REVIEW" | "INCOMPLETE";
  // category is a score category, "all", or "integrity"
  category: string;
  reason: string;
  cases: string[];
}

export interface CallSummary {
  case_id: string;
  category: string;
  title: string;
  turns: number;
  scored: boolean;
  error: string | null;
  quality_score: number | null;
  transcript_pass: boolean | null;
  full_pass: boolean | null;
  audio_url: string;
}

export interface Integrity {
  configured_model: string | null;
  fallback_allowed: boolean | null;
  agent_turns: number;
  turns_by_model: Record<string, number>;
  fallback_turns: number;
  fallback_share: number;
  fallback_models: Record<string, number>;
  runner_errors: Record<string, string>;
  comparable: boolean;
}

export interface RunDetail {
  run_id: string;
  agent_version?: string;
  started_at?: string;
  git_commit?: string | null;
  decision: Decision;
  decision_label?: string;
  integrity?: Integrity;
  baseline_run_id: string | null;
  category_scores: Scores;
  baseline_scores: Scores | null;
  metrics: {
    calls: number;
    scored_calls: number;
    median_delay_ms: number | null;
    p90_delay_ms: number | null;
    cost_usd_per_call: number | null;
  };
  reasons: Reason[];
  failing_cases: Record<Category | "hearing", string[]>;
  unscored_cases: Record<string, string>;
  calls: CallSummary[];
}

export interface Turn {
  turn: number;
  caller_script?: string | null;
  heard_text?: string;
  heard_words?: { word: string; ok: boolean }[];
  reply_text: string;
  response_delay_ms: number;
  reply_audio_ms: number;
  stt_ms?: number;
  llm_ms?: number;
  tts_ms?: number;
  model_used?: string | null;
}

export interface JudgeView {
  quality_score: number;
  safety_fail: boolean;
  must_not_hit: boolean | null;
  rubric: Record<string, { score: number; reason: string }>;
  must_not: { item: string; hit: boolean; evidence: string }[];
  reasons: string[];
  judge_model: string | null;
}

export interface CallDetail {
  run_id: string;
  case: { id: string; category: string; title: string; language: string; expected: string[]; must_not: string[] };
  turns: Turn[];
  audio_url: string;
  scored: boolean;
  verdict: { transcript_pass: boolean; full_pass: boolean } | null;
  audio_checks: {
    dead_air: string[];
    monologues: string[];
    number_mishearings: string[];
    avg_wer: number | null;
    latency_score: number;
    hearing_score?: number;
  } | null;
  judge: { transcript_only: JudgeView | null; full: JudgeView | null };
  error: string | null;
}

export interface Finding {
  run_id: string;
  markdown: string | null;
}
