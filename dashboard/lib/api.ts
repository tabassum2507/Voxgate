// Where the dashboard reads its data from.
//   local:  the FastAPI backend (uvicorn api.main:app --port 8000)
//   static: public/data/*.json from scripts/export_static.py (NEXT_PUBLIC_STATIC=1)
import type { CallDetail, Finding, RunDetail, RunListItem } from "./types";

// NEXT_PUBLIC_STATIC=1: read recorded runs from public/data/*.json (e.g. on Vercel).
// It does not change the build; the server and its API routes (live demo) still run.
export const IS_STATIC = process.env.NEXT_PUBLIC_STATIC === "1";
const API = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000").replace(/\/$/, "");

async function getJson<T>(url: string): Promise<T> {
  // no-store: scores change while a run is being scored; a reload must show the latest.
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(res.status === 404 ? "Not found" : `${res.status} ${detail.slice(0, 200)}`);
  }
  return res.json() as Promise<T>;
}

const enc = encodeURIComponent;

export const api = {
  runs: () => getJson<RunListItem[]>(IS_STATIC ? "/data/runs.json" : `${API}/runs`),
  run: (id: string) => getJson<RunDetail>(IS_STATIC ? `/data/runs/${enc(id)}.json` : `${API}/runs/${enc(id)}`),
  call: (id: string, caseId: string) =>
    getJson<CallDetail>(
      IS_STATIC ? `/data/calls/${enc(id)}/${enc(caseId)}.json` : `${API}/runs/${enc(id)}/calls/${enc(caseId)}`,
    ),
  finding: (id: string) =>
    getJson<Finding>(IS_STATIC ? `/data/findings/${enc(id)}.json` : `${API}/runs/${enc(id)}/finding`),
};

/** Audio URLs from the API are relative to the API; static ones are relative to this site. */
export function audioSrc(url: string): string {
  return IS_STATIC ? url : `${API}${url}`;
}
