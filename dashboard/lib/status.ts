import type { Decision } from "./types";

/** Visual status used by badges, dots and chips. */
export type Status = "ship" | "review" | "block" | "incomplete";

export const STATUS_CLASSES: Record<Status, { text: string; bg: string; dot: string; border: string }> = {
  ship: { text: "text-ship", bg: "bg-ship/15", dot: "bg-ship", border: "border-ship/40" },
  review: { text: "text-review", bg: "bg-review/15", dot: "bg-review", border: "border-review/40" },
  block: { text: "text-block", bg: "bg-block/15", dot: "bg-block", border: "border-block/40" },
  incomplete: { text: "text-incomplete", bg: "bg-incomplete/15", dot: "bg-incomplete", border: "border-incomplete/40" },
};

export function decisionStatus(decision: Decision): Status {
  switch (decision) {
    case "SHIP":
      return "ship";
    case "REVIEW":
      return "review";
    case "BLOCK":
      return "block";
    default:
      return "incomplete"; // INCOMPLETE, MISSING, UNKNOWN
  }
}

/** pass / warn / fail / none for a category or a single check. */
export type Verdict = "pass" | "warn" | "fail" | "none";

export const VERDICT_STATUS: Record<Verdict, Status> = {
  pass: "ship",
  warn: "review",
  fail: "block",
  none: "incomplete",
};

export const VERDICT_LABEL: Record<Verdict, string> = {
  pass: "pass",
  warn: "review",
  fail: "fail",
  none: "-",
};
