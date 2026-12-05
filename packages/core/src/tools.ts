import { spawn } from "node:child_process";
import { readFile, writeFile, mkdir, readdir, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { Tool } from "./types.js";

const SKIP = new Set(["node_modules", ".git", "target", "dist", ".next", "__pycache__", ".venv"]);
const MAX_OUT = 30_000;
const clip = (s: string) => (s.length > MAX_OUT ? s.slice(0, MAX_OUT) + `\n…[dipotong ${s.length - MAX_OUT} karakter]` : s);
const abs = (cwd: string, p: string) => (isAbsolute(p) ? p : resolve(cwd, p));

async function* walk(dir: string, depth = 12): AsyncGenerator<string> {
  if (depth < 0) return;
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (SKIP.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p, depth - 1); else yield p;
  }
}

export function globToRegex(g: string): RegExp {
  let r = "";
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === "*") {
      if (g[i + 1] === "*") { r += ".*"; i++; if (g[i + 1] === "/") i++; } else r += "[^/]*";
    } else if (c === "?") r += "[^/]";
    else if (c === "{") r += "(?:";
    else if (c === "}") r += ")";
    else if (c === ",") r += "|";
    else r += c.replace(/[.+^$()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${r}$`);
}

export const coreTools: Tool[] = [
  {
    name: "read",
    description: "Baca file teks. Mengembalikan baris bernomor.",
    parameters: { type: "object", properties: { path: { type: "string" }, offset: { type: "number", description: "baris awal (1-based)" }, limit: { type: "number" } }, required: ["path"] },
    async run({ path, offset = 1, limit = 2000 }, { cwd }) {
      const lines = (await readFile(abs(cwd, path), "utf8")).split("\n");
      const s = Math.max(1, offset) - 1;
      return clip(lines.slice(s, s + limit).map((l, i) => `${String(s + i + 1).padStart(5)}  ${l}`).join("\n"));
    },
  },
  {
    name: "write",
    description: "Tulis (timpa) file. Folder dibuat otomatis.",
    dangerous: true,
    parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] },
    async run({ path, content }, { cwd }) {
      const p = abs(cwd, path);
      await mkdir(dirname(p), { recursive: true });
      await writeFile(p, content);
      return `Ditulis ${relative(cwd, p)} (${content.length} karakter)`;
    },
  },
  {
    name: "edit",
    description: "Ganti teks persis `old` dengan `new` di file. `old` harus unik kecuali replaceAll=true.",
    dangerous: true,
    parameters: { type: "object", properties: { path: { type: "string" }, old: { type: "string" }, new: { type: "string" }, replaceAll: { type: "boolean" } }, required: ["path", "old", "new"] },
    async run({ path, old, new: nw, replaceAll }, { cwd }) {
      const p = abs(cwd, path);
      const src = await readFile(p, "utf8");
      const n = src.split(old).length - 1;
      if (n === 0) throw new Error("teks `old` tidak ditemukan");
      if (n > 1 && !replaceAll) throw new Error(`teks \`old\` muncul ${n}x; beri konteks lebih atau replaceAll=true`);
      await writeFile(p, replaceAll ? src.split(old).join(nw) : src.replace(old, () => nw));
      return `Edit OK (${replaceAll ? n : 1} penggantian) di ${relative(cwd, p)}`;
    },
  },
  {
    name: "bash",
    description: "Jalankan perintah shell di folder proyek. Mengembalikan stdout+stderr dan exit code.",
    dangerous: true,
    parameters: { type: "object", properties: { command: { type: "string" }, timeoutSec: { type: "number" } }, required: ["command"] },
    run({ command, timeoutSec = 120 }, { cwd }) {
      return new Promise((res) => {
        const win = process.platform === "win32";
        const p = spawn(win ? "cmd" : "sh", win ? ["/d", "/s", "/c", command] : ["-c", command], { cwd });
        let out = "";
        const add = (d: Buffer) => { if (out.length < MAX_OUT * 2) out += d.toString(); };
        p.stdout.on("data", add); p.stderr.on("data", add);
        const t = setTimeout(() => { p.kill("SIGKILL"); out += `\n[timeout ${timeoutSec}s]`; }, timeoutSec * 1000);
        p.on("close", (code) => { clearTimeout(t); res(clip(out) + `\n[exit ${code}]`); });
        p.on("error", (e) => { clearTimeout(t); res(`gagal menjalankan: ${e.message}`); });
      });
    },
  },
  {
    name: "ls",
    description: "Daftar isi folder.",
    parameters: { type: "object", properties: { path: { type: "string" } } },
    async run({ path = "." }, { cwd }) {
      const d = abs(cwd, path);
      const es = await readdir(d, { withFileTypes: true });
      return es.map((e) => (e.isDirectory() ? e.name + "/" : e.name)).sort().join("\n") || "(kosong)";
    },
  },
  {
    name: "glob",
    description: "Cari file dengan pola glob, mis. `src/**/*.ts`.",
    parameters: { type: "object", properties: { pattern: { type: "string" }, path: { type: "string" } }, required: ["pattern"] },
    async run({ pattern, path = "." }, { cwd }) {
      const root = abs(cwd, path), re = globToRegex(pattern), hits: string[] = [];
      for await (const f of walk(root)) {
        const rel = relative(root, f).replaceAll("\\", "/");
        if (re.test(rel)) hits.push(rel);
        if (hits.length >= 500) break;
      }
      return hits.join("\n") || "(tidak ada)";
    },
  },
  {
    name: "grep",
    description: "Cari regex di isi file. Hasil: file:baris:teks.",
    parameters: { type: "object", properties: { pattern: { type: "string" }, path: { type: "string" }, include: { type: "string", description: "glob nama file, mis. *.ts" } }, required: ["pattern"] },
    async run({ pattern, path = ".", include }, { cwd }) {
      const root = abs(cwd, path), re = new RegExp(pattern), inc = include ? globToRegex("**/" + include) : null, hits: string[] = [];
      for await (const f of walk(root)) {
        const rel = relative(root, f).replaceAll("\\", "/");
        if (inc && !inc.test(rel)) continue;
        try {
          if ((await stat(f)).size > 1_000_000) continue;
          (await readFile(f, "utf8")).split("\n").forEach((l, i) => { if (re.test(l) && hits.length < 300) hits.push(`${rel}:${i + 1}:${l.slice(0, 200)}`); });
        } catch { /* binary / unreadable */ }
        if (hits.length >= 300) break;
      }
      return hits.join("\n") || "(tidak ada)";
    },
  },
  {
    name: "remember",
    description: "Simpan catatan ke memori jangka panjang (preferensi pengguna, fakta proyek). scope: 'global' atau nama skill.",
    parameters: { type: "object", properties: { text: { type: "string" }, scope: { type: "string" } }, required: ["text"] },
    async run({ text, scope = "global" }, { memory }) { return `Tersimpan #${memory.add(text, scope).id}`; },
  },
  {
    name: "forget",
    description: "Hapus catatan memori berdasarkan id.",
    parameters: { type: "object", properties: { id: { type: "number" } }, required: ["id"] },
    async run({ id }, { memory }) { return memory.remove(id) ? "Dihapus" : "id tidak ada"; },
  },
];
