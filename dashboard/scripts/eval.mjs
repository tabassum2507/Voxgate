// `npm run eval`: run the Python evaluation pipeline (scripts/eval_all.py) from the
// dashboard folder, with the project's venv if there is one. Extra args are passed on,
// e.g. `npm run eval -- --runs latest:v2_broken`.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const venv = process.platform === "win32" ? join(root, "venv", "Scripts", "python.exe") : join(root, "venv", "bin", "python");
const python = existsSync(venv) ? venv : process.platform === "win32" ? "python" : "python3";
const done = spawnSync(python, [join(root, "scripts", "eval_all.py"), ...process.argv.slice(2)], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, PYTHONIOENCODING: "utf-8" },
});
process.exit(done.status ?? 1);
