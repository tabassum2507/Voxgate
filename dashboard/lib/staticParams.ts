// Build-time params for the dynamic routes (server only).
//
// Recorded runs (NEXT_PUBLIC_STATIC=1): prerender every run and call in public/data,
// written by `python scripts/export_static.py`.
// Live API mode: Cache Components needs at least one param at build time.
// Either way, ids not listed here are still rendered on request (the page loads its
// data in the browser), so a placeholder is enough when there is nothing to list.
import fs from "node:fs";
import path from "node:path";

const DATA = path.join(process.cwd(), "public", "data");
const PLACEHOLDER = "__placeholder__";
const isStatic = process.env.NEXT_PUBLIC_STATIC === "1";

function exportedRunIds(): string[] {
  try {
    const runs = JSON.parse(fs.readFileSync(path.join(DATA, "runs.json"), "utf-8")) as { run_id: string }[];
    return runs.map((r) => r.run_id).filter((id) => fs.existsSync(path.join(DATA, "runs", `${id}.json`)));
  } catch {
    return [];
  }
}

export function runParams(): { id: string }[] {
  const ids = isStatic ? exportedRunIds() : [];
  return ids.length ? ids.map((id) => ({ id })) : [{ id: PLACEHOLDER }];
}

export function callParams(): { id: string; case: string }[] {
  const out: { id: string; case: string }[] = [];
  if (isStatic) {
    for (const id of exportedRunIds()) {
      const dir = path.join(DATA, "calls", id);
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir)) if (f.endsWith(".json")) out.push({ id, case: f.replace(/\.json$/, "") });
    }
  }
  return out.length ? out : [{ id: PLACEHOLDER, case: PLACEHOLDER }];
}
