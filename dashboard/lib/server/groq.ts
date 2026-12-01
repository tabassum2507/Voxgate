// Minimal Groq client for the live demo (server only: the key never reaches the browser).
// Mirrors agent/llm.py: a "You have no tools" line, and one retry on tool_use_failed.
import "server-only";

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const NO_TOOLS_LINE = "You have no tools. Reply only with plain text.";

export class GroqError extends Error {
  constructor(
    public status: number,
    public code: string | null,
    message: string,
  ) {
    super(message);
  }
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface GroqReply {
  text: string;
  latencyMs: number;
  model: string;
  toolRetries: number;
  usage: { input: number; output: number };
}

export async function groqChat(opts: {
  model: string;
  system: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  json?: boolean;
  reasoningEffort?: string;
}): Promise<GroqReply> {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new GroqError(500, "no_key", "GROQ_API_KEY is not set on the server");

  const body: Record<string, unknown> = {
    model: opts.model,
    messages: [{ role: "system", content: `${opts.system}\n\n${NO_TOOLS_LINE}` }, ...opts.messages],
    temperature: opts.temperature ?? 0.3,
    max_tokens: opts.maxTokens ?? 300,
  };
  if (opts.json) body.response_format = { type: "json_object" };
  if (opts.reasoningEffort) body.reasoning_effort = opts.reasoningEffort;

  let toolRetries = 0;
  for (;;) {
    const start = performance.now();
    const res = await fetch(GROQ_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    const latencyMs = Math.round(performance.now() - start);
    const data = await res.json().catch(() => ({}));

    if (res.ok) {
      const text: string = data.choices?.[0]?.message?.content ?? "";
      return {
        text: text.replace(/<think>[\s\S]*?<\/think>/g, "").trim(),
        latencyMs,
        model: opts.model,
        toolRetries,
        usage: { input: data.usage?.prompt_tokens ?? 0, output: data.usage?.completion_tokens ?? 0 },
      };
    }
    const code: string | null = data.error?.code ?? null;
    if (code === "tool_use_failed" && toolRetries === 0) {
      toolRetries += 1; // gpt-oss sometimes answers as a tool call; retry once on the same model
      continue;
    }
    throw new GroqError(res.status, code, data.error?.message ?? `Groq error ${res.status}`);
  }
}
