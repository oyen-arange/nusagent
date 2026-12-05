import { spawn, type ChildProcess } from "node:child_process";
import type { McpServerConfig } from "../config.js";
import type { Skill, Tool } from "../types.js";

/** Minimal MCP client over stdio (newline-delimited JSON-RPC 2.0). */
export class McpClient {
  private p: ChildProcess;
  private id = 0;
  private pending = new Map<number, { ok: (v: any) => void; err: (e: Error) => void }>();
  private buf = "";
  stderr = "";

  constructor(public name: string, cfg: McpServerConfig, cwd: string) {
    const win = process.platform === "win32";
    this.p = spawn(cfg.command, cfg.args ?? [], { cwd, env: { ...process.env, ...cfg.env }, stdio: ["pipe", "pipe", "pipe"], shell: win });
    this.p.stdout!.on("data", (d: Buffer) => {
      this.buf += d.toString();
      let i;
      while ((i = this.buf.indexOf("\n")) >= 0) {
        const line = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + 1);
        if (!line) continue;
        try {
          const m = JSON.parse(line);
          const w = m.id != null ? this.pending.get(m.id) : undefined;
          if (w) { this.pending.delete(m.id); m.error ? w.err(new Error(m.error.message ?? "MCP error")) : w.ok(m.result); }
        } catch { /* ignore non-JSON noise */ }
      }
    });
    this.p.stderr!.on("data", (d: Buffer) => { this.stderr = (this.stderr + d.toString()).slice(-2000); });
    this.p.on("exit", () => { for (const w of this.pending.values()) w.err(new Error(`server '${name}' berhenti. ${this.stderr}`)); this.pending.clear(); });
    this.p.on("error", (e) => { for (const w of this.pending.values()) w.err(e); this.pending.clear(); });
  }

  private send(o: object) { this.p.stdin!.write(JSON.stringify(o) + "\n"); }

  request(method: string, params: object = {}, timeout = 30000): Promise<any> {
    const id = ++this.id;
    return new Promise((ok, err) => {
      const t = setTimeout(() => { this.pending.delete(id); err(new Error(`${method} timeout`)); }, timeout);
      this.pending.set(id, { ok: (v) => { clearTimeout(t); ok(v); }, err: (e) => { clearTimeout(t); err(e); } });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }

  async init() {
    await this.request("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "nusagent", version: "0.1.0" } });
    this.send({ jsonrpc: "2.0", method: "notifications/initialized" });
  }

  async listTools(): Promise<{ name: string; description?: string; inputSchema?: any }[]> {
    return (await this.request("tools/list")).tools ?? [];
  }

  async call(name: string, args: object): Promise<string> {
    const r = await this.request("tools/call", { name, arguments: args }, 120000);
    const text = (r.content ?? []).map((c: any) => (c.type === "text" ? c.text : `[${c.type}]`)).join("\n");
    return r.isError ? `ERROR: ${text}` : text;
  }

  close() { try { this.p.kill(); } catch { /* ignore */ } }
}

const clients = new Map<string, McpClient>();
const safe = (s: string) => s.replace(/[^a-zA-Z0-9_]/g, "_");

export function makeMcpSkill(servers: Record<string, McpServerConfig>, cwd: string): Skill {
  return {
    name: "mcp",
    description: "Hubungkan server MCP (tools eksternal) dari nusagent.json",
    defaultOn: true,
    memoryScope: "mcp",
    brain: `Skill MCP aktif. Tool berawalan "mcp_<server>_" berasal dari server MCP eksternal yang dikonfigurasi pengguna. Gunakan jika relevan; jelaskan singkat apa yang kamu panggil.`,
    async hands() {
      const tools: Tool[] = [];
      for (const [name, cfg] of Object.entries(servers)) {
        try {
          let c = clients.get(name);
          if (!c) { c = new McpClient(name, cfg, cwd); await c.init(); clients.set(name, c); }
          for (const t of await c.listTools()) {
            const client = c;
            tools.push({
              name: `mcp_${safe(name)}_${safe(t.name)}`.slice(0, 64),
              description: `[MCP:${name}] ${t.description ?? t.name}`,
              parameters: t.inputSchema ?? { type: "object", properties: {} },
              dangerous: true,
              run: (args) => client.call(t.name, args),
            });
          }
        } catch (e: any) {
          tools.push({ name: `mcp_${safe(name)}_error`, description: `Server MCP '${name}' gagal start`, parameters: { type: "object", properties: {} }, run: async () => `Gagal: ${e.message}` });
        }
      }
      return tools;
    },
    onDisable() { for (const c of clients.values()) c.close(); clients.clear(); },
  };
}
