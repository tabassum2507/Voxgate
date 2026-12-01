// Live demo agent: one Priya turn. POST { history: [{role, content}] } -> { text, latency_ms }.
// An empty history starts a call (counted against the per-IP daily limit).
// GET -> { enabled }: whether this server can run the demo (has GROQ_API_KEY).
import { connection } from "next/server";
import { GroqError, groqChat, type ChatMessage } from "@/lib/server/groq";
import { DEMO_SYSTEM_PROMPT } from "@/lib/server/prompt.generated";
import { LIMITS, clientIp, take } from "@/lib/server/rateLimit";

const MODEL = "openai/gpt-oss-20b";
const CALL_START = "(The call has connected. Greet the caller and begin.)"; // same as agent/agent.py
const MAX_CHARS = 600;

export async function GET() {
  await connection(); // decide per request, not at build time: the key may be added later
  return Response.json(
    { enabled: Boolean(process.env.GROQ_API_KEY), model: MODEL, limits: LIMITS },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const history = Array.isArray(body?.history) ? body.history : null;
  if (!history) return Response.json({ error: "bad_request" }, { status: 400 });

  const messages: ChatMessage[] = [];
  for (const m of history) {
    if ((m?.role !== "user" && m?.role !== "assistant") || typeof m?.content !== "string") {
      return Response.json({ error: "bad_request" }, { status: 400 });
    }
    messages.push({ role: m.role, content: m.content.slice(0, MAX_CHARS) });
  }
  if (messages.filter((m) => m.role === "user").length > LIMITS.turnsPerCall) {
    return Response.json({ error: "turn_limit" }, { status: 400 });
  }
  if (messages.length === 0 && !take("call", clientIp(request), LIMITS.callsPerDay)) {
    return Response.json({ error: "limit" }, { status: 429 });
  }

  try {
    const reply = await groqChat({
      model: MODEL,
      system: DEMO_SYSTEM_PROMPT,
      messages: [{ role: "user", content: CALL_START }, ...messages],
      temperature: 0.3,
      maxTokens: 300,
      reasoningEffort: "low",
    });
    return Response.json({ text: reply.text, latency_ms: reply.latencyMs, model: reply.model, tool_retries: reply.toolRetries });
  } catch (e) {
    const status = e instanceof GroqError && e.status === 429 ? 429 : 502;
    return Response.json({ error: status === 429 ? "busy" : "error" }, { status });
  }
}
