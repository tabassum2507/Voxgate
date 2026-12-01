import Link from "next/link";
import { AlertTriangle, ArrowLeft } from "lucide-react";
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

export function formatDate(iso: string | undefined | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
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
