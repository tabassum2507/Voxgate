"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AudioWaveform,
  Check,
  ChevronDown,
  ExternalLink,
  History,
  Gauge,
  GitCompareArrows,
  LayoutDashboard,
  ListChecks,
  Menu,
  Moon,
  PhoneCall,
  Rocket,
  Search,
  Sun,
  TriangleAlert,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { IS_STATIC } from "@/lib/api";
import { useWorkspace } from "@/lib/workspace";
import { DECISION_WORD, fmtShort, runLabel, versionName, versionPurpose } from "@/lib/vg";
import { DecisionDot, Kbd } from "./ui";
import { AUTHOR_LINKS, REPO_URL, SITE } from "@/lib/site";

export const NAV = [
  { href: "/", label: "Overview", key: "o", icon: LayoutDashboard },
  { href: "/runs", label: "Runs", key: "u", icon: History },
  { href: "/scenarios", label: "Scenarios", key: "s", icon: ListChecks },
  { href: "/evaluators", label: "Evaluators", key: "e", icon: Gauge },
  { href: "/failures", label: "Failures", key: "f", icon: TriangleAlert },
  { href: "/versions", label: "Versions", key: "v", icon: GitCompareArrows },
  { href: "/release", label: "Release", key: "r", icon: Rocket },
] as const;

export const DEMO_NAV = [
  { href: "/call", label: "Live call", key: "c", icon: PhoneCall },
  { href: "/finding", label: "Audio finding", key: "a", icon: AudioWaveform },
] as const;

const ALL_NAV = [...NAV, ...DEMO_NAV];

function pageTitle(path: string): string[] {
  if (path.startsWith("/runs/") && path.length > 6) {
    const [, , id, , caseId] = path.split("/");
    return caseId ? ["Runs", decodeURIComponent(id), decodeURIComponent(caseId)] : ["Runs", decodeURIComponent(id)];
  }
  const hit = ALL_NAV.find((n) => (n.href === "/" ? path === "/" : path.startsWith(n.href)));
  return [hit?.label ?? "Overview"];
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  // Close the mobile menu when the page changes (state adjusted during render, not in an effect).
  const [lastPath, setLastPath] = useState(path);
  if (lastPath !== path) {
    setLastPath(path);
    setMenuOpen(false);
  }

  // ⌘K / Ctrl+K palette and "G then <key>" navigation.
  useEffect(() => {
    let gAt = 0;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
        return;
      }
      const t = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || t?.closest("input, textarea, select, [contenteditable]")) return;
      const k = e.key.toLowerCase();
      if (k === "g") {
        gAt = Date.now();
        return;
      }
      if (Date.now() - gAt < 1200) {
        const hit = ALL_NAV.find((n) => n.key === k);
        if (hit) {
          e.preventDefault();
          router.push(hit.href);
        }
        gAt = 0;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);

  const crumbs = pageTitle(path);
  return (
    <div className="flex min-h-dvh">
      {/* Sidebar: fixed on desktop, an overlay menu on mobile */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 w-60 shrink-0 border-r border-border bg-background transition-transform duration-150 md:translate-x-0",
          menuOpen ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <Sidebar path={path} onPalette={() => setPaletteOpen(true)} onClose={() => setMenuOpen(false)} />
      </aside>
      {menuOpen && <div className="vg-fade fixed inset-0 z-30 bg-overlay md:hidden" onClick={() => setMenuOpen(false)} />}

      <div className="flex min-w-0 flex-1 flex-col md:pl-60">
        <header className="sticky top-0 z-20 flex h-11 items-center gap-2 border-b border-border bg-background/90 px-4 backdrop-blur sm:px-6">
          <button
            onClick={() => setMenuOpen(true)}
            className="-ml-1 rounded-md p-1 text-muted-foreground hover:bg-hover hover:text-foreground md:hidden"
            aria-label="Open menu"
          >
            <Menu className="size-4" />
          </button>
          <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-[13px]">
            <span className="hidden text-muted-foreground sm:inline">Voxgate</span>
            {crumbs.map((c, i) => (
              <span key={i} className="flex min-w-0 items-center gap-1.5">
                <span className={cn("text-muted-foreground/60", i === 0 && "hidden sm:inline")}>/</span>
                <span className={cn("truncate", i === crumbs.length - 1 ? "text-foreground" : "text-muted-foreground")}>{c}</span>
              </span>
            ))}
          </nav>
          <div className="ml-auto flex min-w-0 items-center gap-2">
            <RunSwitcher />
            <button
              onClick={() => setPaletteOpen(true)}
              className="hidden items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs text-muted-foreground transition-colors duration-150 hover:bg-hover sm:flex"
            >
              <Search className="size-3" /> Search <Kbd>⌘K</Kbd>
            </button>
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
          {IS_STATIC && <DemoBanner />}
          {children}
        </main>
      </div>

      {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)} />}
    </div>
  );
}

/** "Interactive product demo" note on the read-only (static) site. */
function DemoBanner() {
  return (
    <div className="mb-6 flex flex-col gap-2 rounded-lg border border-border bg-card px-4 py-2.5 sm:flex-row sm:items-center sm:gap-4">
      <p className="min-w-0 flex-1 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">Interactive product demo</span>
        <span className="mx-1.5 text-muted-foreground/50">·</span>
        Explore real evaluation results from reproducible test runs. Test cases, thresholds and the evaluation harness are in
        the GitHub repository.
      </p>
      <a
        href={REPO_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex h-7 shrink-0 items-center gap-1.5 self-start rounded-md border border-border bg-background px-2.5 text-xs font-medium transition-colors duration-150 hover:bg-hover sm:self-auto"
      >
        View on GitHub <ExternalLink className="size-3" />
      </a>
    </div>
  );
}

/** The selected run, always visible in the header; the dropdown lists every run in the same format. */
function RunSwitcher() {
  const { runs, runId, setRunId, catalog } = useWorkspace();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const run = runs?.find((r) => r.run_id === runId);
  if (!runs) return <span className="text-xs text-muted-foreground">Loading runs…</span>;
  if (!run) return <span className="text-xs text-muted-foreground">No runs yet</span>;
  return (
    <div ref={box} className="relative min-w-0">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={`Run ID: ${run.run_id}`}
        className="flex min-w-0 max-w-[60vw] items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs transition-colors duration-150 hover:bg-hover sm:max-w-none"
      >
        <DecisionDot decision={run.decision} />
        <span className="tnum truncate">
          <span className="sm:hidden">{versionName(catalog, run.agent_version)} · {DECISION_WORD[run.decision] ?? run.decision}</span>
          <span className="hidden sm:inline">{runLabel(run, catalog)}</span>
        </span>
        <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
      </button>
      {open && (
        <div role="listbox" aria-label="Runs" className="vg-pop absolute right-0 top-full z-50 mt-1 w-[min(92vw,360px)] overflow-hidden rounded-lg border border-border bg-popover p-1">
          <div className="px-2 pb-1 pt-1.5 text-[11px] text-muted-foreground">Runs · newest first</div>
          {runs.map((r) => (
            <button
              key={r.run_id}
              role="option"
              aria-selected={r.run_id === runId}
              onClick={() => {
                setRunId(r.run_id);
                setOpen(false);
              }}
              className={cn(
                "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors duration-150",
                r.run_id === runId ? "bg-secondary" : "hover:bg-hover",
              )}
            >
              <DecisionDot decision={r.decision} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="truncate">{versionName(catalog, r.agent_version)}</span>
                  <span className="ml-auto shrink-0 text-[10px] font-medium text-muted-foreground">{DECISION_WORD[r.decision] ?? r.decision}</span>
                </span>
                <span className="tnum block truncate text-[11px] text-muted-foreground">{fmtShort(r.date)}</span>
                <span className="block truncate font-mono text-[10px] text-muted-foreground/70">{r.run_id}</span>
              </span>
              {r.run_id === runId && <Check className="size-3.5 shrink-0 text-primary" />}
            </button>
          ))}
          <Link href="/runs" onClick={() => setOpen(false)} className="mt-1 block border-t border-border px-2 pb-1 pt-2 text-[11px] text-muted-foreground hover:text-foreground">
            All runs →
          </Link>
        </div>
      )}
    </div>
  );
}

function Sidebar({ path, onPalette, onClose }: { path: string; onPalette: () => void; onClose: () => void }) {
  const active = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2.5 px-4 pb-3 pt-4">
        <span className="flex size-6 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <AudioWaveform className="size-3.5" />
        </span>
        <div className="min-w-0 leading-tight">
          <div className="text-[13px] font-medium">Voxgate</div>
          <div className="truncate text-[11px] text-muted-foreground">Priya · screening agent</div>
        </div>
        <button onClick={onClose} className="ml-auto rounded-md p-1 text-muted-foreground hover:bg-hover md:hidden" aria-label="Close menu">
          <X className="size-4" />
        </button>
      </div>

      <nav className="flex-1 space-y-px overflow-y-auto px-2">
        {NAV.map((n) => (
          <NavItem key={n.href} href={n.href} label={n.label} icon={n.icon} active={active(n.href)} />
        ))}
        <div className="px-2 pb-1 pt-5 text-[11px] text-muted-foreground">Live demo (separate)</div>
        {DEMO_NAV.map((n) => (
          <NavItem key={n.href} href={n.href} label={n.label} icon={n.icon} active={active(n.href)} />
        ))}
      </nav>

      <div className="space-y-2 border-t border-border px-3 py-3">
        <div className="flex items-center gap-1">
          <button
            onClick={onPalette}
            className="flex flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-xs text-muted-foreground transition-colors duration-150 hover:bg-hover hover:text-foreground"
          >
            <Search className="size-3.5" /> Command menu <span className="ml-auto"><Kbd>⌘K</Kbd></span>
          </button>
          <ThemeToggle />
        </div>
        {!IS_STATIC && <p className="px-2 text-[11px] text-muted-foreground">Local dev · live API</p>}
        <p className="flex flex-wrap gap-x-3 gap-y-0.5 px-2 text-[11px] text-muted-foreground">
          <span className="w-full">Built by {SITE.author}</span>
          {AUTHOR_LINKS.map((l) => (
            <a key={l.href} href={l.href} target="_blank" rel="noopener noreferrer" className="hover:text-foreground">
              {l.label}
            </a>
          ))}
        </p>
      </div>
    </div>
  );
}

function NavItem({ href, label, icon: Icon, active }: { href: string; label: string; icon: React.ElementType; active: boolean }) {
  return (
    <Link
      href={href}
      className={cn(
        "flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] transition-colors duration-150",
        active ? "bg-secondary text-foreground" : "text-muted-foreground hover:bg-hover hover:text-foreground",
      )}
      aria-current={active ? "page" : undefined}
    >
      <Icon className="size-4" />
      {label}
    </Link>
  );
}

function ThemeToggle() {
  const [light, setLight] = useState<boolean | null>(null);
  useEffect(() => {
    // Read the theme the inline script in layout.tsx applied before paint.
    const id = requestAnimationFrame(() => setLight(document.documentElement.classList.contains("light")));
    return () => cancelAnimationFrame(id);
  }, []);
  const toggle = () => {
    const next = !document.documentElement.classList.contains("light");
    document.documentElement.classList.toggle("light", next);
    window.localStorage.setItem("voxgate.theme", next ? "light" : "dark");
    setLight(next);
  };
  return (
    <button
      onClick={toggle}
      className="rounded-md p-1.5 text-muted-foreground transition-colors duration-150 hover:bg-hover hover:text-foreground"
      aria-label={light ? "Switch to dark theme" : "Switch to light theme"}
      title={light ? "Dark theme" : "Light theme"}
    >
      {light ? <Moon className="size-3.5" /> : <Sun className="size-3.5" />}
    </button>
  );
}

// --------------------------------------------------------- command palette
interface Item {
  group: string;
  label: string;
  hint?: string;
  keys?: string[];
  run: () => void;
}

function CommandPalette({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const { runs, catalog, setRunId, setFocus } = useWorkspace();
  const [q, setQ] = useState("");
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const go = useCallback(
    (href: string) => {
      router.push(href);
      onClose();
    },
    [router, onClose],
  );

  const items = useMemo<Item[]>(() => {
    const out: Item[] = [
      ...NAV.map((n) => ({ group: "Pages", label: n.label, keys: ["G", n.key.toUpperCase()], run: () => go(n.href) })),
      ...DEMO_NAV.map((n) => ({ group: "Demo", label: n.label, keys: ["G", n.key.toUpperCase()], run: () => go(n.href) })),
    ];
    for (const r of runs ?? [])
      out.push({
        group: "Runs",
        label: `${versionName(catalog, r.agent_version)} — ${fmtShort(r.date)}`,
        hint: DECISION_WORD[r.decision] ?? r.decision,
        run: () => {
          setRunId(r.run_id);
          go("/release");
        },
      });
    for (const v of catalog?.versions ?? [])
      out.push({ group: "Versions", label: v.name, hint: versionPurpose(catalog, v.id) ?? "Prompt version", run: () => go(`/versions#${v.id}`) });
    for (const c of catalog?.cases ?? [])
      out.push({
        group: "Test cases",
        label: `${c.id} · ${c.title}`,
        hint: c.severity,
        run: () => {
          setFocus({ kind: "case", id: c.id });
          go("/scenarios");
        },
      });
    return out;
  }, [runs, catalog, go, setRunId, setFocus]);

  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return items.filter((it) => words.every((w) => `${it.group} ${it.label} ${it.hint ?? ""}`.toLowerCase().includes(w))).slice(0, 60);
  }, [items, q]);

  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    list.current?.querySelector(`[data-i="${index}"]`)?.scrollIntoView({ block: "nearest" });
  }, [index]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") onClose();
    else if (e.key === "ArrowDown") {
      e.preventDefault();
      setIndex((i) => Math.min(i + 1, shown.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") shown[index]?.run();
  };

  let lastGroup = "";
  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center px-4 pt-[12vh]" onKeyDown={onKey}>
      <div className="vg-fade absolute inset-0 bg-overlay" onClick={onClose} />
      <div role="dialog" aria-label="Command menu" className="vg-pop relative w-full max-w-xl overflow-hidden rounded-lg border border-border bg-popover">
        <div className="flex items-center gap-2 border-b border-border px-3">
          <Search className="size-4 text-muted-foreground" />
          <input
            ref={input}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setIndex(0);
            }}
            placeholder="Jump to a page, run, version or test case…"
            className="h-11 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
          />
          <Kbd>Esc</Kbd>
        </div>
        <div ref={list} className="max-h-[50vh] overflow-y-auto p-1.5">
          {shown.length === 0 && <p className="px-3 py-6 text-center text-[13px] text-muted-foreground">No matches</p>}
          {shown.map((it, i) => {
            const header = it.group !== lastGroup;
            lastGroup = it.group;
            return (
              <div key={`${it.group}-${it.label}-${i}`}>
                {header && <div className="px-2 pb-1 pt-2 text-[11px] text-muted-foreground">{it.group}</div>}
                <button
                  data-i={i}
                  onMouseMove={() => setIndex(i)}
                  onClick={it.run}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left text-[13px]",
                    i === index ? "bg-secondary text-foreground" : "text-foreground/90",
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{it.label}</span>
                  {it.hint && <span className="hidden truncate text-xs text-muted-foreground sm:inline">{it.hint}</span>}
                  {it.keys && (
                    <span className="flex gap-1">
                      {it.keys.map((k) => (
                        <Kbd key={k}>{k}</Kbd>
                      ))}
                    </span>
                  )}
                </button>
              </div>
            );
          })}
        </div>
        <div className="flex items-center gap-3 border-t border-border px-3 py-2 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1"><Kbd>↑</Kbd><Kbd>↓</Kbd> move</span>
          <span className="flex items-center gap-1"><Kbd>↵</Kbd> open</span>
          <span className="ml-auto flex items-center gap-1"><Kbd>G</Kbd> then a letter jumps to a page</span>
        </div>
      </div>
    </div>
  );
}
