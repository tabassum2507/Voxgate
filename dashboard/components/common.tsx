import Link from "next/link";
import { AlertTriangle, ArrowLeft, ChevronRight } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { AnyCategory } from "@/lib/derive";
import { CHECK_HELP, CHECK_LABEL, COPY, DECISION_LABEL } from "@/lib/labels";
import { cn } from "@/lib/utils";
import { STATUS_CLASSES, VERDICT_LABEL, VERDICT_STATUS, decisionStatus, type Status, type Verdict } from "@/lib/status";
import type { Decision } from "@/lib/types";

/** Pill with a soft tinted background, coloured text and a small dot. */
export function StatusPill({
  status,
  children,
  size = "sm",
  className,
}: {
  status: Status;
  children: React.ReactNode;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const s = STATUS_CLASSES[status];
  const sizing = {
    sm: "gap-1.5 px-2.5 py-0.5 text-xs",
    md: "gap-2 px-3 py-1 text-sm",
    lg: "gap-2.5 px-4 py-1.5 text-base",
  }[size];
  const dot = { sm: "size-1.5", md: "size-2", lg: "size-2.5" }[size];
  return (
    <span
      className={cn(
        "inline-flex items-center justify-center whitespace-nowrap rounded-full font-semibold tracking-wide",
        sizing,
        s.bg,
        s.text,
        className,
      )}
    >
      <span className={cn("shrink-0 rounded-full", dot, s.dot)} />
      {children}
    </span>
  );
}

export function DecisionBadge({
  decision,
  size = "sm",
  className,
}: {
  decision: Decision;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  return (
    <StatusPill status={decisionStatus(decision)} size={size} className={className}>
      {decision}
    </StatusPill>
  );
}

export function StatusDot({ status, className }: { status: Status; className?: string }) {
  return <span className={cn("inline-block size-2 shrink-0 rounded-full", STATUS_CLASSES[status].dot, className)} />;
}

/** Small chip for a category or check: label + verdict colour. */
export function VerdictChip({ label, verdict, title }: { label: string; verdict: Verdict; title?: string }) {
  const s = STATUS_CLASSES[VERDICT_STATUS[verdict]];
  return (
    <span
      title={title ?? `${label}: ${VERDICT_LABEL[verdict]}`}
      className={cn("inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium", s.bg, s.text)}
    >
      <span className={cn("size-1.5 rounded-full", s.dot)} />
      {label}
    </span>
  );
}

/** Pass/fail cell for tables. */
export function VerdictCell({ verdict }: { verdict: Verdict }) {
  if (verdict === "none") return <span className="font-mono text-muted-foreground">-</span>;
  const s = STATUS_CLASSES[VERDICT_STATUS[verdict]];
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs font-medium", s.text)}>
      <span className={cn("size-1.5 rounded-full", s.dot)} />
      {VERDICT_LABEL[verdict]}
    </span>
  );
}

export function ErrorState({ message }: { message: string }) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-block/40 bg-block/10 p-4 text-sm">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-block" />
      <div>
        <p className="font-medium">Could not load data</p>
        <p className="text-muted-foreground">{message}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          Is the API running? <code className="font-mono">uvicorn api.main:app --port 8000</code>
        </p>
      </div>
    </div>
  );
}

export function BackLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
    >
      <ArrowLeft className="size-3.5" />
      {children}
    </Link>
  );
}

/**
 * A date in the visitor's own time zone and locale (e.g. "1 Dec 2026, 7:29 pm IST").
 * Run times are stored in UTC; this always runs in the browser (data is fetched
 * client-side), so the time zone shown is the visitor's, never the server's.
 */
export function formatDate(iso: string | undefined | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(d);
}

/** "X of N not scored yet" for runs that are (partly) waiting for the judge. */
export function notScoredText(unscored: number, total: number): string | null {
  return unscored > 0 ? `${unscored} of ${total} not scored yet` : null;
}

export function ScoredBar({ scored, total }: { scored: number; total: number }) {
  const pct = total ? Math.round((100 * scored) / total) : 0;
  return (
    <div className="w-full">
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
        <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-1 font-mono text-[11px] text-muted-foreground">
        {scored}/{total} scored
      </p>
    </div>
  );
}

/** SHIP / REVIEW / BLOCK badge with its plain meaning ("Ready to release") beside or under it. */
export function DecisionWithLabel({
  decision,
  size = "md",
  stacked = false,
  className,
}: {
  decision: Decision;
  size?: "sm" | "md" | "lg";
  stacked?: boolean;
  className?: string;
}) {
  const s = STATUS_CLASSES[decisionStatus(decision)];
  return (
    <span className={cn("inline-flex gap-x-2.5 gap-y-1", stacked ? "flex-col items-start" : "flex-wrap items-center", className)}>
      <DecisionBadge decision={decision} size={size} />
      <span className={cn("font-semibold", s.text, size === "lg" ? "text-xl" : "text-base")}>{DECISION_LABEL[decision]}</span>
    </span>
  );
}

const MARK: Record<Verdict, { sign: string; word: string }> = {
  pass: { sign: "✓", word: "passed" },
  warn: { sign: "✗", word: "needs a look" },
  fail: { sign: "✗", word: "failed" },
  none: { sign: "–", word: "not checked yet" },
};

/** One check as ✓ / ✗ / – with its plain name; hover or tap explains it in one sentence. */
export function CheckMark({ category, verdict, showLabel = true }: { category: AnyCategory; verdict: Verdict; showLabel?: boolean }) {
  const s = STATUS_CLASSES[VERDICT_STATUS[verdict]];
  const mark = MARK[verdict];
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-2 rounded-md text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary"
          aria-label={`${CHECK_LABEL[category]}: ${mark.word}`}
        >
          <span
            className={cn(
              "flex size-6 shrink-0 items-center justify-center rounded-full text-sm font-bold",
              verdict === "none" ? "bg-white/[0.06] text-muted-foreground" : cn(s.bg, s.text),
            )}
          >
            {mark.sign}
          </span>
          {showLabel && <span className={cn(verdict === "none" && "text-muted-foreground")}>{CHECK_LABEL[category]}</span>}
        </button>
      </TooltipTrigger>
      <TooltipContent className="text-sm">
        <p className="font-semibold">
          {CHECK_LABEL[category]}: {mark.word}
        </p>
        <p className="text-muted-foreground">{CHECK_HELP[category]}</p>
      </TooltipContent>
    </Tooltip>
  );
}

/** Collapsed by default: run ids, model names and other details for technical readers. */
export function TechnicalDetails({
  children,
  className,
  plain = false,
}: {
  children: React.ReactNode;
  className?: string;
  /** true: children keep their own styling (e.g. a Card) instead of the small mono box. */
  plain?: boolean;
}) {
  return (
    <details className={cn("group text-sm", className)}>
      <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 text-xs text-muted-foreground transition-colors select-none hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" />
        {COPY.techDetails}
      </summary>
      {plain ? (
        <div className="mt-3">{children}</div>
      ) : (
        <div className="mt-3 space-y-1.5 rounded-lg border border-border bg-white/[0.02] p-3 font-mono text-xs break-all text-muted-foreground">
          {children}
        </div>
      )}
    </details>
  );
}

/** "label: value" row inside TechnicalDetails. */
export function TechRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <p>
      <span className="text-muted-foreground/70">{label}: </span>
      <span className="text-foreground">{value ?? "-"}</span>
    </p>
  );
}
