#!/usr/bin/env node
// Server lokal untuk UI desktop/web: HTTP + SSE. Hanya bind ke 127.0.0.1.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Session } from "./session.js";

const here = fileURLToPath(new URL(".", import.meta.url));
const UI = resolve(process.env.NUSAGENT_UI ?? join(here, "../../../ui"));
const ASSETS = resolve(process.env.NUSAGENT_ASSETS ?? join(here, "../../../assets"));
const port = Number(process.env.PORT ?? process.argv[2] ?? 4096);
const cwd = process.env.NUSAGENT_CWD ?? process.cwd();
const token = process.env.NUSAGENT_TOKEN ?? ""; // opsional (wajib bila HOST bukan loopback)
const host = process.env.HOST ?? "127.0.0.1";   // pakai 0.0.0.0 untuk port publik/VPS
const allowed = (process.env.NUSAGENT_ALLOWED_ORIGINS ?? "").split(",").map((x) => x.trim()).filter(Boolean);
if (host !== "127.0.0.1" && host !== "localhost" && !token) { console.error("Menolak start: HOST publik wajib disertai NUSAGENT_TOKEN (agent bisa menjalankan perintah shell)."); process.exit(1); }

const s = new Session(cwd);
const clients = new Set<import("node:http").ServerResponse>();
s.subscribe((e) => { for (const c of clients) c.write(`data: ${JSON.stringify(e)}\n\n`); });

const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".ico": "image/x-icon", ".svg": "image/svg+xml", ".json": "application/json" };
const body = (req: import("node:http").IncomingMessage) => new Promise<any>((res) => { let d = ""; req.on("data", (c) => (d += c)); req.on("end", () => { try { res(JSON.parse(d || "{}")); } catch { res({}); } }); });

async function serveFile(root: string, rel: string, res: import("node:http").ServerResponse) {
  const p = normalize(join(root, rel));
  if (!p.startsWith(root)) { res.writeHead(403).end(); return; }
  try { const b = await readFile(p); res.writeHead(200, { "content-type": MIME[extname(p)] ?? "application/octet-stream" }).end(b); }
  catch { res.writeHead(404).end("not found"); }
}

createServer((req, res) => { handle(req, res).catch((e) => { console.error("request error:", e?.message ?? e); if (!res.headersSent) res.writeHead(500); res.end(); }); }).listen(port, host, () => console.log(`NUSAgent server → http://${host}:${port}  (cwd: ${cwd})`));

async function handle(req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) {
  const url = new URL(req.url ?? "/", "http://x");
  // Tolak request lintas-origin dari web page lain (DNS rebinding / CSRF ke localhost)
  const origin = req.headers.origin;
  let sameOrigin = false;
  try { sameOrigin = !!origin && !!req.headers.host && new URL(origin).host === req.headers.host; } catch { /* Origin: "null" atau tidak valid → dianggap asing */ }
  if (origin && !sameOrigin && !allowed.includes(origin) && !/^(https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?|tauri:\/\/localhost|https?:\/\/tauri\.localhost)$/.test(origin)) { res.writeHead(403).end("forbidden"); return; }
  if (origin && allowed.includes(origin)) { res.setHeader("access-control-allow-origin", origin); res.setHeader("access-control-allow-headers", "content-type,x-nusagent-token"); res.setHeader("access-control-allow-methods", "GET,POST,OPTIONS"); }
  if (req.method === "OPTIONS") { res.writeHead(204).end(); return; }
  const tk = req.headers["x-nusagent-token"] ?? url.searchParams.get("token");
  if (token && url.pathname.startsWith("/api/") && tk !== token) { res.writeHead(401).end(); return; }

  if (url.pathname === "/api/events") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    res.write(`data: ${JSON.stringify(s.hello())}\n\n`);
    clients.add(res); req.on("close", () => clients.delete(res)); return;
  }
  if (req.method === "POST" && url.pathname === "/api/prompt") { const b = await body(req); void s.input(String(b.text ?? "")); res.writeHead(202).end(); return; }
  if (req.method === "POST" && url.pathname === "/api/answer") { const b = await body(req); s.answer(b.id, b.value); res.writeHead(204).end(); return; }
  if (req.method === "POST" && url.pathname === "/api/cancel") { s.cancel(); res.writeHead(204).end(); return; }
  if (url.pathname === "/api/health") { res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true })); return; }
  if (url.pathname.startsWith("/assets/")) return serveFile(ASSETS, url.pathname.slice(8), res);
  return serveFile(UI, url.pathname === "/" ? "index.html" : url.pathname.slice(1), res);
}
