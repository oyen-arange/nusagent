import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const tmp = mkdtempSync(join(tmpdir(), "nusa-"));
process.env.NUSAGENT_HOME = join(tmp, "home");
process.env.NUSAGENT_AUTO_APPROVE = "1";
process.env.NUSAGENT_API_KEY = "test";
const here = dirname(fileURLToPath(import.meta.url));

// --- mock OpenAI-compatible server (skenario bertahap)
let turn = 0; const seenTools = [];
const srv = createServer((req, res) => {
  let d = ""; req.on("data", (c) => (d += c)); req.on("end", () => {
    const b = JSON.parse(d); turn++; seenTools.push((b.tools ?? []).map((t) => t.function.name));
    const call = (name, args) => ({ choices: [{ message: { content: "", tool_calls: [{ id: "t" + turn, type: "function", function: { name, arguments: JSON.stringify(args) } }] } }] });
    const r = turn === 1 ? call("write", { path: "hello.txt", content: "halo" })
      : turn === 2 ? call("ask_user", { question: "Pakai apa?", options: ["TS", "Rust"] })
      : turn === 3 ? call("mcp_mock_echo", { text: "hi" })
      : { choices: [{ message: { content: "selesai" } }] };
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(r));
  });
}).listen(0);
await new Promise((r) => srv.once("listening", r));
process.env.NUSAGENT_BASE_URL = `http://127.0.0.1:${srv.address().port}/v1`;

const { Session } = await import("../dist/session.js");
const { loadConfig } = await import("../dist/config.js");
writeMcpCfg();
function writeMcpCfg() {
  // nusagent.json di folder proyek berisi server MCP palsu
  import("node:fs").then(({ writeFileSync }) => writeFileSync(join(tmp, "nusagent.json"), JSON.stringify({ mcp: { mock: { command: process.execPath, args: [join(here, "mock-mcp.mjs")] } } })));
}
await new Promise((r) => setTimeout(r, 100));

const s = new Session(tmp);
const evs = []; s.subscribe((e) => { evs.push(e); if (e.type === "ask") s.answer(e.id, e.options[1]); });

// 1. skills auto terpasang & ON
assert.deepEqual(s.agent.skillList().map((k) => [k.name, k.on]), [["clarify", true], ["mcp", true], ["kitesurf", true]]);

// 2. loop agent: write → ask_user → MCP → jawaban akhir
await s.input("buat file hello");
assert.equal(readFileSync(join(tmp, "hello.txt"), "utf8"), "halo");
const ask = evs.find((e) => e.type === "ask"); assert.ok(ask && ask.options.length === 2);
const mcpEnd = evs.find((e) => e.type === "tool_end" && e.name === "mcp_mock_echo");
assert.equal(mcpEnd?.output, "echo:hi");
assert.ok(evs.some((e) => e.type === "text" && e.text === "selesai"));
assert.ok(seenTools[0].includes("browse_open") && seenTools[0].includes("ask_user"));

// 3. /skill kitesurf off → tool browse hilang, persisten
evs.length = 0;
await s.input("/skill kitesurf off");
assert.equal(s.agent.isOn("kitesurf"), false);
const names = (await s.agent.tools()).map((t) => t.name);
assert.ok(!names.some((n) => n.startsWith("browse_")) && names.includes("ask_user"));
assert.equal(loadConfig(tmp).skills.kitesurf, false);
await s.input("/skill kitesurf on");
assert.ok((await s.agent.tools()).some((t) => t.name === "browse_open"));

// 4. info skill, skill tak dikenal
evs.length = 0; await s.input("/skill clarify");
assert.ok(evs.some((e) => e.type === "info" && e.text.includes("OTAK")));
evs.length = 0; await s.input("/skill nope on");
assert.ok(evs.some((e) => e.type === "error"));

// 5. memori masuk system prompt
s.agent.memory.add("user suka Rust", "clarify");
assert.ok(s.agent.systemPrompt().includes("user suka Rust"));
await s.agent.setSkill("clarify", false);
assert.ok(!s.agent.systemPrompt().includes("user suka Rust"));

// 6. grep/glob
const { coreTools } = await import("../dist/tools.js");
const ctx = { cwd: tmp, host: s.agent.host, memory: s.agent.memory };
assert.match(await coreTools.find((t) => t.name === "glob").run({ pattern: "*.txt" }, ctx), /hello\.txt/);
assert.match(await coreTools.find((t) => t.name === "grep").run({ pattern: "halo" }, ctx), /hello\.txt:1:halo/);

console.log("SMOKE OK");
process.exit(0);
