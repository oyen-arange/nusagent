import type { Agent } from "./agent.js";

export const HELP = `Perintah:
  /skill                     daftar skill & statusnya
  /skill <nama> on|off       aktif/nonaktifkan skill (mis. /skill kitesurf off)
  /skill <nama>              info skill (otak, memori, tangan)
  /memory                    lihat memori   |  /memory clear
  /tools                     tool yang aktif sekarang
  /model <nama>              ganti model
  /clear                     reset percakapan
  /help  /exit`;

/** returns true if input was a slash command (handled). */
export async function handleCommand(agent: Agent, line: string): Promise<boolean> {
  if (!line.startsWith("/")) return false;
  const [cmd, ...a] = line.slice(1).trim().split(/\s+/);
  const say = (text: string) => agent.host.emit({ type: "info", text });
  switch (cmd) {
    case "help": say(HELP); break;
    case "skill": case "skills": {
      if (!a[0] || a[0] === "list") {
        agent.host.emit({ type: "skills", skills: agent.skillList() });
        say(agent.skillList().map((s) => `${s.on ? "●" : "○"} ${s.name.padEnd(9)} ${s.description}`).join("\n"));
      } else if (a[1] === "on" || a[1] === "off") {
        try { await agent.setSkill(a[0], a[1] === "on"); say(`skill ${a[0]} → ${a[1].toUpperCase()}`); }
        catch (e: any) { agent.host.emit({ type: "error", text: e.message }); }
      } else {
        const s = agent.find(a[0]);
        if (!s) { agent.host.emit({ type: "error", text: `skill '${a[0]}' tidak ada` }); break; }
        const hands = (await s.hands({ cwd: agent.cwd, host: agent.host, memory: agent.memory })).map((t) => t.name);
        say(`${s.name} [${agent.isOn(s.name) ? "ON" : "OFF"}]\n${s.description}\n\nOTAK:\n${s.brain}\n\nMEMORI: scope "${s.memoryScope ?? "-"}" (${agent.memory.list([s.memoryScope ?? ""]).length} catatan)\nTANGAN: ${hands.join(", ") || "-"}`);
      }
      break;
    }
    case "memory": {
      if (a[0] === "clear") { agent.memory.clear(); say("Memori dikosongkan."); }
      else say(agent.memory.list().map((n) => `#${n.id} [${n.scope}] ${n.text}`).join("\n") || "(memori kosong)");
      break;
    }
    case "tools": say((await agent.tools()).map((t) => t.name).join(", ")); break;
    case "model": if (a[0]) { agent.setModel(a[0]); say(`model → ${a[0]}`); } else say(`model: ${agent.cfg.model}`); break;
    case "clear": agent.reset(); say("Percakapan direset."); break;
    case "exit": case "quit": say("bye"); break;
    default: agent.host.emit({ type: "error", text: `perintah tidak dikenal: /${cmd}. Coba /help` });
  }
  agent.host.emit({ type: "done" });
  return true;
}
