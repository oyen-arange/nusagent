import type { Config } from "./config.js";
import type { Message, Tool, ToolCall } from "./types.js";

export interface Reply { text: string; toolCalls: ToolCall[] }

const parseArgs = (s: unknown) => {
  if (typeof s !== "string") return (s ?? {}) as Record<string, unknown>;
  try { return JSON.parse(s || "{}"); } catch { return {}; }
};

async function post(url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal });
  const t = await r.text();
  if (!r.ok) throw new Error(`LLM ${r.status}: ${t.slice(0, 500)}`);
  return JSON.parse(t);
}

/** OpenAI-compatible (OpenAI, OpenRouter, Ollama, LM Studio, Groq, ...) */
async function openai(cfg: Config, msgs: Message[], tools: Tool[], signal?: AbortSignal): Promise<Reply> {
  const messages = msgs.map((m) => {
    if (m.role === "tool") return { role: "tool", tool_call_id: m.toolCallId, content: m.content };
    if (m.role === "assistant" && m.toolCalls?.length)
      return { role: "assistant", content: m.content || null, tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) };
    return { role: m.role, content: m.content };
  });
  const body: Record<string, unknown> = { model: cfg.model, messages };
  if (tools.length) body.tools = tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));
  const j = await post(`${cfg.baseUrl.replace(/\/$/, "")}/chat/completions`, { authorization: `Bearer ${cfg.apiKey}` }, body, signal);
  const m = j.choices?.[0]?.message ?? {};
  return {
    text: m.content ?? "",
    toolCalls: (m.tool_calls ?? []).map((c: any) => ({ id: c.id, name: c.function.name, args: parseArgs(c.function.arguments) })),
  };
}

async function anthropic(cfg: Config, msgs: Message[], tools: Tool[], signal?: AbortSignal): Promise<Reply> {
  const system = msgs.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const out: { role: string; content: any }[] = [];
  const push = (role: string, block: any) => {
    const last = out.at(-1);
    if (last && last.role === role) last.content.push(block); else out.push({ role, content: [block] });
  };
  for (const m of msgs) {
    if (m.role === "system") continue;
    if (m.role === "user") push("user", { type: "text", text: m.content });
    else if (m.role === "tool") push("user", { type: "tool_result", tool_use_id: m.toolCallId, content: m.content });
    else {
      const a = m as Extract<Message, { role: "assistant" }>;
      if (a.content) push("assistant", { type: "text", text: a.content });
      for (const c of a.toolCalls ?? []) push("assistant", { type: "tool_use", id: c.id, name: c.name, input: c.args });
    }
  }
  const body: Record<string, unknown> = { model: cfg.model, max_tokens: 8192, system, messages: out };
  if (tools.length) body.tools = tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
  const j = await post(`${cfg.baseUrl.replace(/\/$/, "")}/v1/messages`, { "x-api-key": cfg.apiKey, "anthropic-version": "2023-06-01" }, body, signal);
  const blocks: any[] = j.content ?? [];
  return {
    text: blocks.filter((b) => b.type === "text").map((b) => b.text).join(""),
    toolCalls: blocks.filter((b) => b.type === "tool_use").map((b) => ({ id: b.id, name: b.name, args: b.input ?? {} })),
  };
}

export type Provider = (msgs: Message[], tools: Tool[], signal?: AbortSignal) => Promise<Reply>;

export function makeProvider(cfg: Config): Provider {
  return (m, t, s) => (cfg.provider === "anthropic" ? anthropic(cfg, m, t, s) : openai(cfg, m, t, s));
}
