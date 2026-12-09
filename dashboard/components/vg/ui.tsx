"use client";

// Small, quiet building blocks for the Linear-style pages: 1px borders, 6-8px radius,
// no shadows or gradients, status colour only where it carries meaning.
import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { SEVERITY_LABEL } from "@/lib/vg";
import type { Decision, Severity } from "@/lib/types";

export function PageHeader({ title, description, actions }: { title: string; description?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-[17px] font-medium tracking-tight">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-[13px] text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Panel({ title, meta, children, className, bodyClassName }: {
  title?: React.ReactNode;
  meta?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cn("min-w-0 rounded-lg border border-border bg-card", className)}>
      {(title || meta) && (
        <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5">
          <h2 className="text-[13px] font-medium">{title}</h2>
          {meta && <div className="text-xs text-muted-foreground">{meta}</div>}
        </header>
      )}
      <div className={cn("overflow-x-auto p-4", bodyClassName)}>{children}</div>
    </section>
  );
}

const DECISION_TONE: Record<string, string> = {
  SHIP: "bg-ship",
  REVIEW: "bg-review",
  BLOCK: "bg-block",
  INCOMPLETE: "bg-incomplete",
};

export function Dot({ tone, className }: { tone: string; className?: string }) {
  return <span aria-hidden className={cn("inline-block size-1.5 shrink-0 rounded-full", tone, className)} />;
}

export function DecisionDot({ decision, className }: { decision: Decision | undefined; className?: string }) {
  return <Dot tone={DECISION_TONE[decision ?? ""] ?? "bg-incomplete"} className={className} />;
}

const PILL_TONE: Record<string, string> = {
  SHIP: "text-ship bg-ship/10 border-ship/20",
  REVIEW: "text-review bg-review/10 border-review/20",
  BLOCK: "text-block bg-block/10 border-block/20",
  INCOMPLETE: "text-muted-foreground bg-secondary border-border",
};

/** SHIP / REVIEW / BLOCK as a small tinted pill. */
export function DecisionPill({ decision, className }: { decision: Decision | undefined; className?: string }) {
  const d = decision && decision in PILL_TONE ? decision : "INCOMPLETE";
  const label = decision === "UNKNOWN" || decision === "MISSING" || !decision ? "NO RESULT" : decision;
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2 py-px text-[11px] font-medium tracking-wide", PILL_TONE[d], className)}>
      <DecisionDot decision={decision} />
      {label}
    </span>
  );
}

const SEV_TONE: Record<Severity, string> = {
  critical: "text-block bg-block/10 border-block/20",
  major: "text-review bg-review/10 border-review/20",
  minor: "text-muted-foreground bg-secondary border-border",
};

export function SeverityPill({ severity }: { severity: Severity | null | undefined }) {
  if (!severity) return <span className="text-muted-foreground">–</span>;
  return (
    <span className={cn("inline-flex rounded-full border px-2 py-px text-[11px] font-medium", SEV_TONE[severity])}>
      {SEVERITY_LABEL[severity]}
    </span>
  );
}

export function Tag({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center rounded-md border border-border px-1.5 py-px text-[11px] text-muted-foreground", className)}>
      {children}
    </span>
  );
}

export function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="inline-flex min-w-[18px] items-center justify-center rounded border border-border bg-secondary px-1 font-sans text-[10px] text-muted-foreground">
      {children}
    </kbd>
  );
}

/** Pass history: one dot per run, oldest first. */
export function PassDots({ results }: { results: { passed: boolean | null; title: string }[] }) {
  if (!results.length) return <span className="text-xs text-muted-foreground">no runs</span>;
  return (
    <span className="inline-flex items-center gap-1">
      {results.map((r, i) => (
        <span
          key={i}
          title={r.title}
          className={cn(
            "inline-block size-2 rounded-full",
            r.passed === true ? "bg-ship" : r.passed === false ? "bg-block" : "border border-muted-foreground/50",
          )}
        />
      ))}
    </span>
  );
}

export function PassMark({ passed }: { passed: boolean | null | undefined }) {
  if (passed == null) return <span className="text-muted-foreground">–</span>;
  return passed ? <span className="text-ship">Pass</span> : <span className="text-block">Fail</span>;
}

export function Stat({ label, value, sub, children }: { label: string; value: React.ReactNode; sub?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-lg border border-border bg-card px-4 py-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="tnum mt-1 flex items-center gap-2 text-[22px] font-medium tracking-tight">{value}</div>
      {sub && <div className="mt-0.5 truncate text-xs text-muted-foreground">{sub}</div>}
      {children}
    </div>
  );
}

export function Delta({ value, unit = "", invert = false }: { value: number | null | undefined; unit?: string; invert?: boolean }) {
  if (value == null) return <span className="text-muted-foreground">–</span>;
  const good = invert ? value < 0 : value > 0;
  const tone = value === 0 ? "text-muted-foreground" : good ? "text-ship" : "text-block";
  return <span className={cn("tnum", tone)}>{value > 0 ? "+" : ""}{value}{unit}</span>;
}

export function EmptyState({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border px-6 py-12 text-center">
      <p className="text-[13px] font-medium">{title}</p>
      {children && <div className="mt-1 max-w-md text-[13px] text-muted-foreground">{children}</div>}
    </div>
  );
}

export function NoRuns() {
  return (
    <EmptyState title="No runs yet">
      Run <code className="rounded bg-secondary px-1 py-px font-mono text-xs">npm run eval</code> to generate results
      (record calls first with <code className="rounded bg-secondary px-1 py-px font-mono text-xs">voxgate run --agent &lt;version id&gt;</code>).
    </EmptyState>
  );
}

export function LoadingBlock({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-2">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-9 animate-pulse rounded-md bg-secondary/60" />
      ))}
    </div>
  );
}

export function ErrorBlock({ message }: { message: string }) {
  return (
    <div className="rounded-lg border border-block/30 bg-block/5 px-4 py-3 text-[13px]">
      <p className="font-medium text-block">Could not load results</p>
      <p className="mt-1 text-muted-foreground">
        {message}. In local dev, start the API: <code className="font-mono text-xs">uvicorn api.main:app --port 8000</code>
      </p>
    </div>
  );
}

// ----------------------------------------------------------------- inputs
export function Select({ value, onChange, options, label, className }: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  label: string;
  className?: string;
}) {
  return (
    <label className={cn("relative inline-flex items-center", className)}>
      <span className="sr-only">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-7 w-full cursor-pointer appearance-none rounded-md border border-border bg-card pl-2.5 pr-7 text-xs text-foreground outline-none transition-colors duration-150 hover:bg-hover focus-visible:border-ring"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <svg aria-hidden viewBox="0 0 16 16" className="pointer-events-none absolute right-2 size-3 text-muted-foreground">
        <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    </label>
  );
}

export function Button({ children, onClick, variant = "secondary", className, type = "button", disabled, title }: {
  children: React.ReactNode;
  onClick?: () => void;
  variant?: "primary" | "secondary" | "ghost";
  className?: string;
  type?: "button" | "submit";
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50",
        variant === "primary" && "bg-primary text-primary-foreground hover:opacity-90",
        variant === "secondary" && "border border-border bg-card hover:bg-hover",
        variant === "ghost" && "text-muted-foreground hover:bg-hover hover:text-foreground",
        className,
      )}
    >
      {children}
    </button>
  );
}

// ----------------------------------------------------------------- drawer
/** Right-side drawer for detail views, so the list stays in place behind it. */
export function Drawer({ open, onClose, title, subtitle, children, width = "max-w-2xl" }: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  width?: string;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    panel.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50">
      <div className="vg-fade absolute inset-0 bg-overlay" onClick={onClose} />
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        className={cn("vg-slide absolute inset-y-0 right-0 flex w-full flex-col border-l border-border bg-background outline-none", width)}
      >
        <header className="flex items-start justify-between gap-3 border-b border-border px-5 py-3.5">
          <div className="min-w-0">
            <div className="text-[14px] font-medium">{title}</div>
            {subtitle && <div className="mt-0.5 text-xs text-muted-foreground">{subtitle}</div>}
          </div>
          <button onClick={onClose} aria-label="Close" className="rounded-md p-1 text-muted-foreground transition-colors duration-150 hover:bg-hover hover:text-foreground">
            <X className="size-4" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ table
export function Th({ children, className }: { children?: React.ReactNode; className?: string }) {
  return <th className={cn("h-8 whitespace-nowrap px-3 text-left text-xs font-normal text-muted-foreground", className)}>{children}</th>;
}

export function Td({ children, className }: { children?: React.ReactNode; className?: string }) {
  return <td className={cn("px-3 py-2 align-middle", className)}>{children}</td>;
}

export function Table({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("overflow-x-auto rounded-lg border border-border bg-card", className)}>
      <table className="w-full border-collapse text-[13px] [&_tbody_tr]:border-t [&_tbody_tr]:border-border">{children}</table>
    </div>
  );
}

export const rowHover = "cursor-pointer transition-colors duration-150 hover:bg-hover";
