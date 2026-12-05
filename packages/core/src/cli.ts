#!/usr/bin/env node
// CLI Node polos (fallback bila binary Rust belum dibangun).
import { createInterface } from "node:readline";
import { Session } from "./session.js";

const c = { dim: (s: string) => `\x1b[2m${s}\x1b[0m`, blue: (s: string) => `\x1b[38;5;39m${s}\x1b[0m`, red: (s: string) => `\x1b[31m${s}\x1b[0m`, yel: (s: string) => `\x1b[33m${s}\x1b[0m` };
const s = new Session(process.cwd());
const rl = createInterface({ input: process.stdin, output: process.stdout });
let resolveDone: (() => void) | null = null;

const ask = (q: string) => new Promise<string>((r) => rl.question(q, r));
s.subscribe(async (e) => {
  switch (e.type) {
    case "text": console.log("\n" + e.text); break;
    case "tool_start": console.log(c.dim(`  ⚙ ${e.name} ${JSON.stringify(e.args).slice(0, 120)}`)); break;
    case "tool_end": if (e.error) console.log(c.red(`  ✗ ${e.output.slice(0, 200)}`)); break;
    case "info": console.log(c.blue(e.text)); break;
    case "error": console.log(c.red("error: " + e.text)); break;
    case "ask": {
      console.log(c.yel(`\n? ${e.question}`));
      e.options.forEach((o, i) => console.log(`  ${i + 1}) ${o}`));
      const a = (await ask("  pilih / ketik jawaban › ")).trim();
      s.answer(e.id, e.options[Number(a) - 1] ?? a); break;
    }
    case "confirm": { const a = (await ask(c.yel(`  izinkan ${e.message}? [y/N] `))).trim().toLowerCase(); s.answer(e.id, a === "y" || a === "yes"); break; }
    case "done": resolveDone?.(); break;
  }
});

const h = s.hello();
console.log(c.blue("NUSAgent") + c.dim(` v${h.version} · ${h.model} · ${h.cwd}`));
console.log(c.dim("skills: " + h.skills.map((k) => `${k.on ? "●" : "○"}${k.name}`).join(" ") + "   (/help)"));
if (!h.hasKey) console.log(c.yel("! API key belum diset. export NUSAGENT_API_KEY=..."));

(async () => {
  for (;;) {
    const line = (await ask(c.blue("\n› "))).trim();
    if (line === "/exit" || line === "/quit") process.exit(0);
    const done = new Promise<void>((r) => (resolveDone = r));
    void s.input(line);
    await done;
  }
})();
