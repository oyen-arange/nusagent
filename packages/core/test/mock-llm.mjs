// LLM palsu (OpenAI-compatible) untuk demo/tes tanpa API key. PORT=4999 node test/mock-llm.mjs
import { createServer } from "node:http";
let n = 0;
createServer((req, res) => {
  let d = ""; req.on("data", (c) => (d += c)); req.on("end", () => {
    const b = JSON.parse(d); const last = b.messages.at(-1);
    let m;
    if (last.role === "user" && !last.content.startsWith("[")) m = { content: "", tool_calls: [{ id: "a" + ++n, type: "function", function: { name: "ask_user", arguments: JSON.stringify({ question: "Pakai bahasa apa?", options: ["TypeScript", "Rust"] }) } }] };
    else m = { content: "Siap! Kamu memilih **" + (last.content || "").replace("Jawaban pengguna: ", "") + "**. Ini `contoh` kode:\n```ts\nconsole.log('halo')\n```" };
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ message: m }] }));
  });
}).listen(Number(process.env.PORT ?? 4999), "127.0.0.1");
