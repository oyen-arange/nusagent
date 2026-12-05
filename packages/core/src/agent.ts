import type { Config } from "./config.js";
import { saveSkillState } from "./config.js";
import { Memory } from "./memory.js";
import { makeProvider, type Provider } from "./provider.js";
import { builtinSkills } from "./skills/index.js";
import { coreTools } from "./tools.js";
import type { Host, Message, Skill, Tool, ToolContext } from "./types.js";

const BASE_PROMPT = `Kamu adalah NUSAgent, agen koding AI yang bekerja di terminal/desktop pengguna dalam folder proyek mereka.
- Bekerja langkah demi langkah: baca kode dulu (glob/grep/read), ubah minimal (edit), verifikasi (bash: build/test).
- Fokus pada hasil nyata; jangan mengarang isi file atau output perintah.
- Jawab dalam bahasa yang dipakai pengguna (default Bahasa Indonesia), ringkas.
- Kamu menguasai TypeScript, JavaScript, Rust, CSS, Python, Go, dan lainnya.`;

export class Agent {
  messages: Message[] = [];
  memory: Memory;
  skills: Skill[];
  private on = new Map<string, boolean>();
  private provider: Provider;
  private abort?: AbortController;

  constructor(public cfg: Config, public cwd: string, public host: Host, opts?: { provider?: Provider; memory?: Memory; skills?: Skill[] }) {
    this.memory = opts?.memory ?? new Memory();
    this.skills = opts?.skills ?? builtinSkills(cfg, cwd);
    this.provider = opts?.provider ?? makeProvider(cfg);
    for (const s of this.skills) this.on.set(s.name, cfg.skills[s.name] ?? s.defaultOn);
  }

  skillList() { return this.skills.map((s) => ({ name: s.name, description: s.description, on: !!this.on.get(s.name) })); }
  isOn(name: string) { return !!this.on.get(name); }
  find(name: string) { return this.skills.find((s) => s.name === name.toLowerCase()); }

  async setSkill(name: string, on: boolean) {
    const s = this.find(name);
    if (!s) throw new Error(`skill '${name}' tidak ada. Pilihan: ${this.skills.map((x) => x.name).join(", ")}`);
    this.on.set(s.name, on);
    if (!on) await s.onDisable?.();
    try { saveSkillState(s.name, on); } catch { /* read-only home */ }
    this.host.emit({ type: "skills", skills: this.skillList() });
  }

  setModel(m: string) { this.cfg.model = m; }
  reset() { this.messages = []; }
  cancel() { this.abort?.abort(); }

  private ctx(): ToolContext { return { cwd: this.cwd, host: this.host, memory: this.memory }; }

  systemPrompt(): string {
    const act = this.skills.filter((s) => this.on.get(s.name));
    const scopes = ["global", ...act.map((s) => s.memoryScope).filter(Boolean) as string[]];
    const notes = this.memory.list(scopes);
    return [
      BASE_PROMPT,
      `Folder kerja: ${this.cwd}\nOS: ${process.platform}`,
      ...act.map((s) => `## Skill: ${s.name}\n${s.brain}`),
      notes.length ? `## Memori\n${notes.map((n) => `- (#${n.id}, ${n.scope}) ${n.text}`).join("\n")}` : "",
    ].filter(Boolean).join("\n\n");
  }

  async tools(): Promise<Tool[]> {
    const t = [...coreTools];
    for (const s of this.skills) if (this.on.get(s.name)) t.push(...(await s.hands(this.ctx())));
    return t;
  }

  async run(userText: string): Promise<void> {
    this.messages.push({ role: "user", content: userText });
    this.abort = new AbortController();
    try {
      for (let step = 0; step < this.cfg.maxSteps; step++) {
        const tools = await this.tools();
        const reply = await this.provider([{ role: "system", content: this.systemPrompt() }, ...this.messages], tools, this.abort.signal);
        this.messages.push({ role: "assistant", content: reply.text, toolCalls: reply.toolCalls });
        if (reply.text) this.host.emit({ type: "text", text: reply.text });
        if (!reply.toolCalls.length) break;
        for (const call of reply.toolCalls) {
          this.host.emit({ type: "tool_start", id: call.id, name: call.name, args: call.args });
          const tool = tools.find((t) => t.name === call.name);
          let output: string, error = false;
          try {
            if (!tool) throw new Error(`tool '${call.name}' tidak ada`);
            if (tool.dangerous && !this.cfg.autoApprove) {
              const brief = call.name === "bash" ? String(call.args.command) : JSON.stringify(call.args).slice(0, 300);
              if (!(await this.host.confirm(`${call.name}: ${brief}`))) throw new Error("ditolak pengguna");
            }
            output = await tool.run(call.args, this.ctx());
          } catch (e: any) { output = `ERROR: ${e.message ?? e}`; error = true; }
          this.host.emit({ type: "tool_end", id: call.id, name: call.name, output: output.slice(0, 4000), error });
          this.messages.push({ role: "tool", toolCallId: call.id, name: call.name, content: output });
        }
        if (step === this.cfg.maxSteps - 1) this.host.emit({ type: "info", text: `Berhenti: mencapai batas ${this.cfg.maxSteps} langkah.` });
      }
    } catch (e: any) {
      if (e?.name === "AbortError") this.host.emit({ type: "info", text: "Dibatalkan." });
      else this.host.emit({ type: "error", text: String(e?.message ?? e) });
    } finally { this.host.emit({ type: "done" }); }
  }
}
