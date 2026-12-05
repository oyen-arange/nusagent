#!/usr/bin/env node
// Sidecar protokol JSON-lines via stdin/stdout. Dipakai oleh cli-rs (TUI Rust) dan Tauri.
import { createInterface } from "node:readline";
import { Session } from "./session.js";

const cwd = process.argv[2] ?? process.cwd();
const s = new Session(cwd);
const out = (o: unknown) => process.stdout.write(JSON.stringify(o) + "\n");
s.subscribe(out);
out(s.hello());

createInterface({ input: process.stdin }).on("line", (line) => {
  let m: any;
  try { m = JSON.parse(line); } catch { return; }
  switch (m.type) {
    case "prompt": void s.input(String(m.text ?? "")); break;
    case "answer": s.answer(m.id, m.value); break;
    case "cancel": s.cancel(); break;
    case "hello": out(s.hello()); break;
  }
}).on("close", () => process.exit(0));
