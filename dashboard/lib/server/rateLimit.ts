// Simple per-IP, per-day limits for the live demo. In-memory: resets when the server
// restarts and is per instance. Good enough to stop casual overuse of the free Groq key.
import "server-only";

const counters = new Map<string, number>(); // "<kind>:<ip>:<YYYY-MM-DD>" -> count

export const LIMITS = {
  callsPerDay: 3, // calls started (opening line) per IP
  gradesPerDay: 3, // /api/grade per IP
  turnsPerCall: 6, // caller turns per call
};

export function clientIp(request: Request): string {
  const fwd = request.headers.get("x-forwarded-for");
  return (fwd?.split(",")[0] ?? request.headers.get("x-real-ip") ?? "local").trim();
}

/** Count one use of `kind` for this IP today; false if the limit is already reached. */
export function take(kind: "call" | "grade", ip: string, limit: number): boolean {
  const key = `${kind}:${ip}:${new Date().toISOString().slice(0, 10)}`;
  const used = counters.get(key) ?? 0;
  if (used >= limit) return false;
  counters.set(key, used + 1);
  if (counters.size > 10_000) counters.clear(); // keep memory bounded
  return true;
}
