"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Copy, Lock, Pencil, Plus, Search } from "lucide-react";
import { api } from "@/lib/api";
import { useRunDetails, useWorkspace } from "@/lib/workspace";
import {
  CHECK_NAME,
  LANG_LABEL,
  SCENARIO_LABEL,
  SEVERITY_LABEL,
  caseHistory,
  fmtDate,
  personaName,
  versionName,
} from "@/lib/vg";
import { cn } from "@/lib/utils";
import { REPO_URL } from "@/lib/site";
import type { Catalog, CaseDef, RunDetailX, RunListItemX, Severity } from "@/lib/types";
import { Button, Drawer, EmptyState, ErrorBlock, LoadingBlock, PageHeader, PassDots, PassMark, Select, SeverityPill, Table, Tag, Td, Th, rowHover } from "./ui";

type Mode = { kind: "view"; id: string } | { kind: "edit"; id: string } | { kind: "new"; from?: CaseDef } | null;

export function Scenarios() {
  const { runs, catalog, error, loading, focus, setFocus } = useWorkspace();
  const ids = useMemo(() => (runs ?? []).map((r) => r.run_id), [runs]);
  const details = useRunDetails(ids);
  const [picked, setPicked] = useState<Mode>(null);
  const [filters, setFilters] = useState({ q: "", language: "all", persona: "all", scenario: "all", severity: "all" });

  // A case opened from the command palette shows until something else is picked.
  const mode: Mode = picked ?? (focus?.kind === "case" ? { kind: "view", id: focus.id } : null);
  const setMode = (m: Mode) => {
    if (focus) setFocus(null);
    setPicked(m);
  };

  if (error) return <ErrorBlock message={error} />;
  if (loading || !catalog || !runs) return <LoadingBlock rows={8} />;

  const set = (k: keyof typeof filters) => (v: string) => setFilters((f) => ({ ...f, [k]: v }));
  const q = filters.q.toLowerCase();
  const shown = catalog.cases.filter(
    (c) =>
      (filters.language === "all" || c.language === filters.language) &&
      (filters.persona === "all" || c.persona === filters.persona) &&
      (filters.scenario === "all" || c.scenario === filters.scenario) &&
      (filters.severity === "all" || c.severity === filters.severity) &&
      (!q || `${c.id} ${c.title}`.toLowerCase().includes(q)),
  );

  return (
    <>
      <PageHeader
        title="Test scenarios"
        description={
          <>
            {catalog.cases.length} scripted calls in <code className="font-mono text-xs">cases/cases.yaml</code>, spoken by the
            callers in <code className="font-mono text-xs">cases/personas.yaml</code>. Each has a stable id and a fixed seed, and
            its caller audio is pre-recorded, so runs are repeatable.
          </>
        }
        actions={
          catalog.edits_allowed ? (
            <Button variant="primary" onClick={() => setMode({ kind: "new" })}>
              <Plus className="size-3.5" /> New case
            </Button>
          ) : (
            <a href={`${REPO_URL}/blob/main/cases/cases.yaml`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
              <Lock className="size-3" /> Test cases are in the GitHub repository
            </a>
          )
        }
      />

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="relative">
          <span className="sr-only">Search cases</span>
          <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            value={filters.q}
            onChange={(e) => set("q")(e.target.value)}
            placeholder="Search"
            className="h-7 w-40 rounded-md border border-border bg-card pl-7 pr-2 text-xs outline-none transition-colors duration-150 placeholder:text-muted-foreground focus-visible:border-ring"
          />
        </label>
        <Select label="Language" value={filters.language} onChange={set("language")} options={[{ value: "all", label: "All languages" }, ...catalog.options.language.map((l) => ({ value: l, label: LANG_LABEL[l] ?? l }))]} />
        <Select label="Persona" value={filters.persona} onChange={set("persona")} options={[{ value: "all", label: "All personas" }, ...catalog.personas.map((p) => ({ value: p.id, label: p.name }))]} />
        <Select label="Category" value={filters.scenario} onChange={set("scenario")} options={[{ value: "all", label: "All categories" }, ...catalog.options.scenario.map((s) => ({ value: s, label: SCENARIO_LABEL[s] ?? s }))]} />
        <Select label="Severity" value={filters.severity} onChange={set("severity")} options={[{ value: "all", label: "All severities" }, ...catalog.options.severity.map((s) => ({ value: s, label: SEVERITY_LABEL[s] }))]} />
        <span className="ml-auto text-xs text-muted-foreground">{shown.length} of {catalog.cases.length}</span>
      </div>

      {shown.length === 0 ? (
        <EmptyState title="No cases match these filters" />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Case</Th>
              <Th className="hidden md:table-cell">Language</Th>
              <Th className="hidden lg:table-cell">Persona</Th>
              <Th className="hidden md:table-cell">Category</Th>
              <Th>Severity</Th>
              <Th>Last run</Th>
              <Th className="hidden sm:table-cell">History</Th>
            </tr>
          </thead>
          <tbody>
            {shown.map((c) => {
              const hist = details.data ? caseHistory(c.id, runs, details.data) : [];
              const last = hist.filter((h) => h.passed != null).at(-1); // latest scored result
              return (
                <tr key={c.id} className={rowHover} onClick={() => setMode({ kind: "view", id: c.id })}>
                  <Td className="max-w-[340px]">
                    <div className="flex items-baseline gap-2">
                      <span className="font-mono text-xs text-muted-foreground">{c.id}</span>
                      <span className="truncate">{c.title}</span>
                    </div>
                  </Td>
                  <Td className="hidden md:table-cell">{LANG_LABEL[c.language]}</Td>
                  <Td className="hidden whitespace-nowrap text-muted-foreground lg:table-cell">{personaName(catalog, c.persona)}</Td>
                  <Td className="hidden whitespace-nowrap md:table-cell">{SCENARIO_LABEL[c.scenario] ?? c.scenario}</Td>
                  <Td><SeverityPill severity={c.severity} /></Td>
                  <Td>{details.loading ? <span className="text-muted-foreground">…</span> : <PassMark passed={last?.passed} />}</Td>
                  <Td className="hidden sm:table-cell">
                    <PassDots results={hist.map((h) => ({ passed: h.passed, title: `${versionName(catalog, h.run.agent_version)} · ${fmtDate(h.run.date)}: ${h.passed == null ? "not scored" : h.passed ? "pass" : "fail"}` }))} />
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}

      <Drawer
        open={!!mode}
        onClose={() => setMode(null)}
        title={drawerTitle(mode, catalog)}
        subtitle={mode?.kind === "view" ? "Test case" : catalog.edits_allowed ? "Saved to cases/cases.yaml (local dev)" : undefined}
        width="max-w-2xl"
      >
        {mode?.kind === "view" && (
          <CaseView
            def={catalog.cases.find((c) => c.id === mode.id)}
            catalog={catalog}
            runs={runs}
            details={details.data}
            onEdit={() => setMode({ kind: "edit", id: mode.id })}
            onDuplicate={(from) => setMode({ kind: "new", from })}
          />
        )}
        {(mode?.kind === "edit" || mode?.kind === "new") && (
          <CaseEditor
            key={mode.kind === "edit" ? mode.id : `new-${mode.from?.id ?? ""}`}
            catalog={catalog}
            initial={mode.kind === "edit" ? catalog.cases.find((c) => c.id === mode.id) : mode.from ? duplicate(mode.from, catalog) : blank(catalog)}
            replaceId={mode.kind === "edit" ? mode.id : null}
            onSaved={(id) => setMode({ kind: "view", id })}
            onCancel={() => setMode(mode.kind === "edit" ? { kind: "view", id: mode.id } : null)}
          />
        )}
      </Drawer>
    </>
  );
}

function drawerTitle(mode: Mode, catalog: Catalog): string {
  if (!mode) return "";
  if (mode.kind === "new") return mode.from ? `Duplicate ${mode.from.id}` : "New test case";
  const c = catalog.cases.find((x) => x.id === mode.id);
  return `${mode.kind === "edit" ? "Edit " : ""}${mode.id}${c ? ` · ${c.title}` : ""}`;
}

// ------------------------------------------------------------------ view
function CaseView({ def, catalog, runs, details, onEdit, onDuplicate }: {
  def?: CaseDef;
  catalog: Catalog;
  runs: RunListItemX[];
  details?: Record<string, RunDetailX>;
  onEdit: () => void;
  onDuplicate: (c: CaseDef) => void;
}) {
  if (!def) return <p className="text-[13px] text-muted-foreground">This case no longer exists.</p>;
  const persona = catalog.personas.find((p) => p.id === def.persona);
  const hist = details ? caseHistory(def.id, runs, details) : [];
  return (
    <div className="space-y-5 text-[13px]">
      <div className="flex flex-wrap items-center gap-1.5">
        <SeverityPill severity={def.severity} />
        <Tag>{SCENARIO_LABEL[def.scenario] ?? def.scenario}</Tag>
        <Tag>{LANG_LABEL[def.language]}</Tag>
        <Tag>tests {CHECK_NAME[def.category]}</Tag>
        <Tag className="font-mono">seed {def.seed ?? "–"}</Tag>
        {def.noise && <Tag>background noise</Tag>}
        {def.pause_ms > 0 && <Tag>{def.pause_ms} ms pauses</Tag>}
        {def.audio_ready === false && <Tag className="border-review/30 text-review">caller audio missing</Tag>}
      </div>
      <div className="flex gap-2">
        {catalog.edits_allowed ? (
          <>
            <Button onClick={onEdit}><Pencil className="size-3.5" /> Edit</Button>
            <Button onClick={() => onDuplicate(def)}><Copy className="size-3.5" /> Duplicate</Button>
          </>
        ) : (
          <a href={`${REPO_URL}/blob/main/cases/cases.yaml`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"><Lock className="size-3" /> View in the GitHub repository</a>
        )}
      </div>

      {persona && (
        <div className="rounded-md border border-border bg-card px-3 py-2.5">
          <div className="text-[11px] text-muted-foreground">Caller persona</div>
          <div className="font-medium">{persona.name}</div>
          <div className="text-muted-foreground">{persona.description}</div>
        </div>
      )}

      <section>
        <h3 className="mb-1.5 text-xs text-muted-foreground">Conversation input (what the caller says, in order)</h3>
        <ol className="space-y-1.5">
          {def.caller_turns.map((t, i) => (
            <li key={i} className="grid grid-cols-[24px_1fr] gap-2 rounded-md border border-border px-3 py-2">
              <span className="tnum text-xs text-muted-foreground">{i + 1}</span>
              <div>
                <p>{t.caller_text_roman}</p>
                <p className="text-xs text-muted-foreground">{t.caller_text}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="grid gap-3 sm:grid-cols-2">
        <List title="Expected behaviour" items={def.expected} />
        <List title="Must not" items={def.must_not} tone="text-block" />
      </section>

      <section>
        <h3 className="mb-1.5 text-xs text-muted-foreground">Results across runs</h3>
        {!details ? (
          <LoadingBlock rows={2} />
        ) : hist.length === 0 ? (
          <p className="text-muted-foreground">Not in any recorded run yet.</p>
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border">
            {[...hist].reverse().map((h) => (
              <li key={h.run.run_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                <PassMark passed={h.passed} />
                <span>{versionName(catalog, h.run.agent_version)}</span>
                <span className="text-xs text-muted-foreground">{fmtDate(h.run.date, true)}</span>
                {!!h.call?.failed_checks?.length && (
                  <span className="text-xs text-muted-foreground">fails {h.call.failed_checks.map((k) => CHECK_NAME[k] ?? k).join(", ")}</span>
                )}
                <Link href={`/runs/${encodeURIComponent(h.run.run_id)}/calls/${def.id}`} className="ml-auto text-xs text-muted-foreground hover:text-foreground">
                  Open call →
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function List({ title, items, tone }: { title: string; items: string[]; tone?: string }) {
  return (
    <div>
      <h3 className="mb-1.5 text-xs text-muted-foreground">{title}</h3>
      <ul className="space-y-1">
        {items.map((x) => (
          <li key={x} className="flex gap-2">
            <span className={cn("mt-[7px] size-1 shrink-0 rounded-full bg-muted-foreground/60", tone && "bg-block/70")} />
            {x}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------- editor
type Draft = Omit<CaseDef, "audio_ready">;

function blank(catalog: Catalog): Draft {
  return {
    id: nextId("quality", catalog),
    category: "quality",
    title: "",
    language: "hinglish",
    persona: catalog.personas[0]?.id ?? "",
    scenario: "happy_path",
    severity: "major",
    seed: nextSeed(catalog),
    noise: false,
    pause_ms: 0,
    caller_turns: [{ caller_text: "", caller_text_roman: "" }],
    expected: [""],
    must_not: [""],
  };
}

function duplicate(from: CaseDef, catalog: Catalog): Draft {
  const { audio_ready: _ignored, ...rest } = from;
  void _ignored;
  return { ...rest, id: nextId(from.category, catalog), title: `${from.title} (copy)`, seed: nextSeed(catalog) };
}

function nextId(category: string, catalog: Catalog): string {
  const letter = category[0].toUpperCase();
  const used = catalog.cases.filter((c) => c.id.startsWith(letter)).map((c) => Number(c.id.slice(1)) || 0);
  return `${letter}${Math.max(0, ...used) + 1}`;
}

function nextSeed(catalog: Catalog): number {
  return Math.max(1000, ...catalog.cases.map((c) => c.seed ?? 0)) + 1;
}

const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

function CaseEditor({ catalog, initial, replaceId, onSaved, onCancel }: {
  catalog: Catalog;
  initial?: Draft;
  replaceId: string | null;
  onSaved: (id: string) => void;
  onCancel: () => void;
}) {
  const { setCatalog } = useWorkspace();
  const [d, setD] = useState<Draft>(initial ?? blank(catalog));
  const [expected, setExpected] = useState(d.expected.join("\n"));
  const [mustNot, setMustNot] = useState(d.must_not.join("\n"));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const up = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const setTurn = (i: number, k: "caller_text" | "caller_text_roman", v: string) =>
    setD((x) => ({ ...x, caller_turns: x.caller_turns.map((t, j) => (j === i ? { ...t, [k]: v } : t)) }));

  const save = async () => {
    setSaving(true);
    setErr(null);
    try {
      const entry: Draft = { ...d, expected: lines(expected), must_not: lines(mustNot), seed: Number(d.seed) };
      const res = await api.saveCase(entry, replaceId);
      setCatalog(res.catalog);
      onSaved(res.saved);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const input = "h-8 w-full rounded-md border border-border bg-card px-2.5 text-[13px] outline-none transition-colors duration-150 focus-visible:border-ring";
  const area = "w-full rounded-md border border-border bg-card px-2.5 py-1.5 text-[13px] outline-none transition-colors duration-150 focus-visible:border-ring";
  return (
    <form
      className="space-y-4 text-[13px]"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-[120px_1fr]">
        <Field label="Id">
          <input className={cn(input, "font-mono", replaceId && "opacity-60")} value={d.id} readOnly={!!replaceId} onChange={(e) => up("id", e.target.value.toUpperCase())} />
        </Field>
        <Field label="Title">
          <input className={input} value={d.title} onChange={(e) => up("title", e.target.value)} placeholder="What this call tests" />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Field label="Tests check">
          <Select label="Check" value={d.category} onChange={(v) => up("category", v as Draft["category"])} options={catalog.options.category.map((c) => ({ value: c, label: CHECK_NAME[c] ?? c }))} className="w-full" />
        </Field>
        <Field label="Language">
          <Select label="Language" value={d.language} onChange={(v) => up("language", v as Draft["language"])} options={catalog.options.language.map((l) => ({ value: l, label: LANG_LABEL[l] ?? l }))} className="w-full" />
        </Field>
        <Field label="Persona">
          <Select label="Persona" value={d.persona} onChange={(v) => up("persona", v)} options={catalog.personas.map((p) => ({ value: p.id, label: p.name }))} className="w-full" />
        </Field>
        <Field label="Category">
          <Select label="Scenario" value={d.scenario} onChange={(v) => up("scenario", v)} options={catalog.options.scenario.map((s) => ({ value: s, label: SCENARIO_LABEL[s] ?? s }))} className="w-full" />
        </Field>
        <Field label="Severity">
          <Select label="Severity" value={d.severity} onChange={(v) => up("severity", v as Severity)} options={catalog.options.severity.map((s) => ({ value: s, label: SEVERITY_LABEL[s] }))} className="w-full" />
        </Field>
        <Field label="Seed">
          <input type="number" min={0} className={cn(input, "tnum")} value={d.seed ?? ""} onChange={(e) => up("seed", e.target.value === "" ? null : Number(e.target.value))} />
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={d.noise} onChange={(e) => up("noise", e.target.checked)} className="accent-[var(--primary)]" /> Background noise
        </label>
        <label className="flex items-center gap-2">
          Pause before each turn
          <input type="number" min={0} step={500} className={cn(input, "tnum w-24")} value={d.pause_ms} onChange={(e) => up("pause_ms", Number(e.target.value) || 0)} /> ms
        </label>
      </div>

      <Field label="Caller turns (Devanagari for the voice and STT ground truth, Roman for people)">
        <div className="space-y-2">
          {d.caller_turns.map((t, i) => (
            <div key={i} className="grid grid-cols-[24px_1fr_auto] gap-2 rounded-md border border-border p-2">
              <span className="tnum pt-1.5 text-xs text-muted-foreground">{i + 1}</span>
              <div className="space-y-1.5">
                <input className={input} value={t.caller_text} onChange={(e) => setTurn(i, "caller_text", e.target.value)} placeholder="देवनागरी में" />
                <input className={input} value={t.caller_text_roman} onChange={(e) => setTurn(i, "caller_text_roman", e.target.value)} placeholder="Roman script" />
              </div>
              <button
                type="button"
                disabled={d.caller_turns.length === 1}
                onClick={() => up("caller_turns", d.caller_turns.filter((_, j) => j !== i))}
                className="self-start rounded px-1.5 text-xs text-muted-foreground hover:text-block disabled:opacity-30"
              >
                Remove
              </button>
            </div>
          ))}
          <Button onClick={() => up("caller_turns", [...d.caller_turns, { caller_text: "", caller_text_roman: "" }])}>
            <Plus className="size-3.5" /> Add turn
          </Button>
        </div>
      </Field>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Expected behaviour (one per line)">
          <textarea rows={4} className={area} value={expected} onChange={(e) => setExpected(e.target.value)} />
        </Field>
        <Field label="Must not (one per line)">
          <textarea rows={4} className={area} value={mustNot} onChange={(e) => setMustNot(e.target.value)} />
        </Field>
      </div>

      {err && <pre className="whitespace-pre-wrap rounded-md border border-block/30 bg-block/5 px-3 py-2 font-sans text-xs text-block">{err}</pre>}
      <p className="text-xs text-muted-foreground">
        Checked against <code className="font-mono">cases/schema.py</code> before saving. New or changed lines need caller audio:{" "}
        <code className="font-mono">python scripts/make_caller_audio.py</code>.
      </p>
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={saving}>{saving ? "Saving…" : "Save case"}</Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1 text-[11px] text-muted-foreground">{label}</div>
      {children}
    </div>
  );
}
