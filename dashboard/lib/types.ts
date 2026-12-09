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

// ------------------------------------------------- evaluation upgrade (2026-12-09)
export type Severity = "critical" | "major" | "minor";

export interface DimensionScore {
  score: number | null;
  passed: boolean | null;
  sources: Record<string, number | null>;
}
export type Dimensions = Record<string, DimensionScore>;

/** The judge's note on the main problem in a call, written at eval time. */
export interface Diagnosis {
  failing_turn: number | null;
  category: string;
  expected_response: string;
  root_cause: string;
  suggested_fix: string;
}

export interface CallSummaryX extends CallSummary {
  language?: string;
  persona?: string | null;
  scenario?: string | null;
  severity?: Severity;
  failed_checks?: string[];
  failure_severity?: Severity | null;
  dimensions?: Dimensions | null;
  diagnosis?: Diagnosis | null;
  reasons?: string[];
}

export interface ThresholdCheck {
  name: string;
  label: string;
  actual: number | null;
  limit: number;
  passed: boolean;
}

export interface RunListItemX extends RunListItem {
  pass_rate?: number | null;
  passed_calls?: number | null;
  critical_failures?: number;
  median_delay_ms?: number | null;
}

export interface RunDetailX extends Omit<RunDetail, "calls" | "metrics"> {
  metrics: RunDetail["metrics"] & { pass_rate?: number | null; passed_calls?: number };
  calls: CallSummaryX[];
  critical_failures?: Record<string, string[]>;
  case_severity?: Record<string, Severity>;
  thresholds?: ThresholdCheck[];
  dimensions?: Record<string, { mean: number | null; passed: number; measured: number }>;
  report_markdown?: string;
}

export interface CallDetailX extends CallDetail {
  dimensions?: Dimensions | null;
  diagnosis?: Diagnosis | null;
  case_meta?: { persona: string; scenario: string; severity: Severity; seed: number | null } | null;
}

export interface CaseDef {
  id: string;
  category: Category;
  title: string;
  language: "en" | "hindi" | "hinglish";
  persona: string;
  scenario: string;
  severity: Severity;
  seed: number | null;
  noise: boolean;
  pause_ms: number;
  caller_turns: { caller_text: string; caller_text_roman: string }[];
  expected: string[];
  must_not: string[];
  audio_ready?: boolean;
}

export interface Persona {
  id: string;
  name: string;
  description: string;
}

export interface DimensionDef {
  id: string;
  name: string;
  definition: string;
  method: "judge" | "rule" | "both";
  sources: string[];
  combine: "mean" | "min";
  criteria: string[];
  added?: string;
}

export interface PromptVersion {
  id: string;
  name: string;
  date: string;
  note: string;
  prompt: string | null;
}

export interface Catalog {
  edits_allowed: boolean;
  cases: CaseDef[];
  personas: Persona[];
  options: { category: string[]; language: string[]; scenario: string[]; severity: Severity[] };
  dimensions: DimensionDef[];
  dimension_pass_score: number;
  changelog: { date: string; changes: string[] }[];
  thresholds: {
    critical: { categories: string[]; severities: string[] };
    thresholds: {
      min_pass_rate: number;
      min_scores: Record<string, number>;
      max_median_delay_ms: number;
      max_latency_failure_cases: number;
      count_hearing_failures: boolean;
      regression_pct: number;
    };
    incomplete: { max_unscored_share: number };
    integrity: { max_fallback_turn_share: number; runner_error_not_comparable: boolean };
  };
  versions: PromptVersion[];
}
