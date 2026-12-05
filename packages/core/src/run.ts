#!/usr/bin/env node
// Mode non-interaktif untuk bridge/skrip:  node dist/run.js "tujuan"   (atau: echo tujuan | node dist/run.js)
// Izin tool: set NUSAGENT_AUTO_APPROVE=1 untuk mengizinkan write/edit/bash otomatis (tanpa ini, ditolak).
import { Session, VERSION } from "./session.js";

if (["--version", "-v", "-V"].includes(process.argv[2] ?? "")) { console.log(`nusagent ${VERSION}`); process.exit(0); }

let goal = process.argv.slice(2).join(" ").trim();
if (!goal && !process.stdin.isTTY) { goal = ""; for await (const c of process.stdin) goal += c; goal = goal.trim(); }
if (!goal) { console.error('pakai: node dist/run.js "tujuan"'); process.exit(2); }

const s = new Session(process.env.NUSAGENT_CWD ?? process.cwd());
let code = 0;
s.subscribe((e) => {
  switch (e.type) {
    case "text": case "info": console.log(e.text); break;
    case "error": console.error("error: " + e.text); code = 1; break;
    case "tool_start": console.error(`  ⚙ ${e.name} ${JSON.stringify(e.args).slice(0, 100)}`); break;
    case "ask": console.error(`  ? ${e.question} → ${e.options[0] ?? ""}`); s.answer(e.id, e.options[0] ?? ""); break; // pilih rekomendasi pertama
    case "confirm": s.answer(e.id, false); console.error(`  ditolak (set NUSAGENT_AUTO_APPROVE=1): ${e.message}`); break;
  }
});
await s.input(goal);
process.exit(code);
