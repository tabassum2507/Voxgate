"use client";

// Shared client state for every page: the runs list, the catalog (cases, personas,
// dimensions, thresholds, versions), the selected run, and a cache of run details.
// Everything is read from saved results (API or public/data); nothing calls an AI.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api } from "./api";
import type { Catalog, RunDetailX, RunListItemX } from "./types";

type Focus = { kind: "case" | "failure"; id: string } | null;

interface Workspace {
  runs?: RunListItemX[];
  catalog?: Catalog;
  error?: string;
  loading: boolean;
  runId: string | null;
  setRunId: (id: string) => void;
  setCatalog: (c: Catalog) => void;
  /** A detail to open when its page mounts (set by the command palette). */
  focus: Focus;
  setFocus: (f: Focus) => void;
}

const Ctx = createContext<Workspace | null>(null);
const RUN_KEY = "voxgate.run";

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const [runs, setRuns] = useState<RunListItemX[]>();
  const [catalog, setCatalog] = useState<Catalog>();
  const [error, setError] = useState<string>();
  const [picked, setPicked] = useState<string | null>(null);
  const [focus, setFocus] = useState<Focus>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([api.runs(), api.catalog()])
      .then(([r, c]) => {
        if (!alive) return;
        setRuns(r);
        setCatalog(c);
        const saved = window.localStorage.getItem(RUN_KEY);
        setPicked(saved && r.some((x) => x.run_id === saved) ? saved : null);
      })
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, []);

  const setRunId = useCallback((id: string) => {
    setPicked(id);
    window.localStorage.setItem(RUN_KEY, id);
  }, []);

  // Default: the newest run (runs come newest first).
  const runId = picked ?? runs?.[0]?.run_id ?? null;
  const value = useMemo<Workspace>(
    () => ({ runs, catalog, error, loading: !error && (!runs || !catalog), runId, setRunId, setCatalog, focus, setFocus }),
    [runs, catalog, error, runId, setRunId, focus],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWorkspace(): Workspace {
  const ws = useContext(Ctx);
  if (!ws) throw new Error("useWorkspace outside WorkspaceProvider");
  return ws;
}

// ------------------------------------------------------------ run details
const runCache = new Map<string, Promise<RunDetailX>>();

function loadRun(id: string): Promise<RunDetailX> {
  let p = runCache.get(id);
  if (!p) {
    p = api.run(id);
    runCache.set(id, p);
    p.catch(() => runCache.delete(id));
  }
  return p;
}

/** Details of several runs (cached for the session). */
export function useRunDetails(ids: (string | null | undefined)[]) {
  const key = ids.filter(Boolean).join(",");
  const [state, setState] = useState<{ key: string; data?: Record<string, RunDetailX>; error?: string }>({ key: "" });

  useEffect(() => {
    if (!key) return;
    let alive = true;
    const list = key.split(",");
    Promise.all(list.map(loadRun))
      .then((ds) => alive && setState({ key, data: Object.fromEntries(list.map((id, i) => [id, ds[i]])) }))
      .catch((e: Error) => alive && setState({ key, error: e.message }));
    return () => {
      alive = false;
    };
  }, [key]);

  const current = state.key === key;
  return {
    data: current ? state.data : undefined,
    error: current ? state.error : undefined,
    loading: !!key && (!current || (!state.data && !state.error)),
  };
}

export function useRunDetail(id: string | null | undefined) {
  const r = useRunDetails([id]);
  return { ...r, data: id ? r.data?.[id] : undefined };
}
