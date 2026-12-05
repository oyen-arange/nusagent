import { Agent } from "./agent.js";
import { handleCommand } from "./commands.js";
import { loadConfig } from "./config.js";
import type { AgentEvent, Host } from "./types.js";

export const VERSION = "0.1.0";

/** Satu sesi agent + jembatan event (dipakai oleh CLI, RPC/TUI, dan server web). */
export class Session {
  agent: Agent;
  private listeners = new Set<(e: AgentEvent) => void>();
  private waiters = new Map<string, (v: any) => void>();
  private seq = 0;
  busy = false;

  constructor(public cwd = process.cwd(), opts?: ConstructorParameters<typeof Agent>[3]) {
    const host: Host = {
      emit: (e) => this.emit(e),
      ask: (question, options) => new Promise((res) => { const id = `q${++this.seq}`; this.waiters.set(id, res); this.emit({ type: "ask", id, question, options }); }),
      confirm: (message) => new Promise((res) => { const id = `c${++this.seq}`; this.waiters.set(id, res); this.emit({ type: "confirm", id, message }); }),
    };
    this.agent = new Agent(loadConfig(cwd), cwd, host, opts);
  }

  subscribe(fn: (e: AgentEvent) => void) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private emit(e: AgentEvent) { for (const l of this.listeners) l(e); }

  /** Jawaban untuk event ask/confirm */
  answer(id: string, value: any) { const w = this.waiters.get(id); if (w) { this.waiters.delete(id); w(value); } }

  hello() { return { type: "ready", version: VERSION, model: this.agent.cfg.model, provider: this.agent.cfg.provider, cwd: this.cwd, hasKey: !!this.agent.cfg.apiKey, skills: this.agent.skillList() }; }

  async input(text: string) {
    const t = text.trim();
    if (!t) return;
    if (this.busy) { this.emit({ type: "error", text: "Agent masih bekerja. Tunggu atau batalkan." }); return; }
    this.busy = true;
    try {
      if (!(await handleCommand(this.agent, t))) {
        if (!this.agent.cfg.apiKey && this.agent.cfg.provider !== "openai") this.emit({ type: "info", text: "API key belum diset (NUSAGENT_API_KEY)." });
        await this.agent.run(t);
      }
    } finally { this.busy = false; }
  }

  cancel() { this.agent.cancel(); for (const [id, w] of this.waiters) { w(typeof id === "string" && id.startsWith("c") ? false : ""); } this.waiters.clear(); }
}
