<p align="center"><img src="assets/logo-full.png" alt="NUSAgent" width="420"></p>

# NUSAgent

Agen koding AI untuk terminal dan desktop, terinspirasi OpenCode. Satu *core* TypeScript, TUI native Rust, UI desktop (Tauri) dengan CSS tema gelap/terang.

```
┌────────────────────────────┐      JSON-lines (stdin/stdout)      ┌──────────────────────────────┐
│ cli-rs  (Rust)             │ ─────────────────────────────────▶ │ packages/core  (TypeScript)  │
│ TUI · run · serve · doctor │ ◀───────────────────────────────── │ agent loop · tools · skills  │
└────────────────────────────┘                                     │ memory · MCP · browser       │
┌────────────────────────────┐      HTTP + SSE (127.0.0.1)         │ provider OpenAI/Anthropic    │
│ src-tauri (Rust) + ui/     │ ─────────────────────────────────▶ │                              │
│ jendela · display · sidecar│                                     └──────────────────────────────┘
└────────────────────────────┘
```

## Mulai cepat

Butuh Node ≥ 20 dan (opsional, untuk TUI native) Rust.

```bash
npm install && npm run build
export NUSAGENT_API_KEY=sk-...          # OpenAI / OpenRouter / Ollama / dll.
node packages/core/dist/cli.js           # CLI Node polos, atau:
npm run build:cli && ./cli-rs/target/release/nusagent   # TUI native
nusagent doctor                          # cek instalasi
```

Anthropic: `NUSAGENT_PROVIDER=anthropic NUSAGENT_MODEL=<model>`. Endpoint lokal (Ollama): `NUSAGENT_BASE_URL=http://localhost:11434/v1`.

Konfigurasi berlapis: `~/.nusagent/config.json` < `./nusagent.json` < env (`NUSAGENT_*`). Contoh: `nusagent.example.json`.

## Skill

Semua skill **terpasang otomatis dan aktif**. Setiap skill = **otak** (instruksi ke model) + **memori** (catatan per skill) + **tangan** (tool).

| Skill | Fungsi | Tangan |
|---|---|---|
| `clarify` | memahami prompt, bertanya bila ambigu, memberi pilihan | `ask_user` |
| `mcp` | menghubungkan server MCP dari `nusagent.json` | `mcp_<server>_<tool>` |
| `kitesurf` | browser: cari & baca web | `browse_search`, `browse_open`, `browse_follow` |

```
/skill                     daftar & status
/skill kitesurf off        matikan  (tersimpan di ~/.nusagent/config.json)
/skill kitesurf on         hidupkan
/skill clarify             lihat otak, memori, tangan
```

Tool inti selalu ada: `read write edit bash ls glob grep remember forget`. `write`, `edit`, `bash`, dan tool MCP meminta persetujuan (kecuali `NUSAGENT_AUTO_APPROVE=1`).

Menambah skill: buat file di `packages/core/src/skills/`, ekspor objek `Skill`, daftarkan di `skills/index.ts`.

## Pembagian peran bahasa

- **Rust – `cli-rs/`**: TUI & CLI native, spawn/pantau/kill sidecar, konversi path Windows↔WSL (`nusagent path`), cek aplikasi terpasang (`doctor`), parsing Markdown cepat.
- **Rust – `src-tauri/`**: jendela desktop, logging, konfigurasi X11/Wayland & WSL, manajemen server lokal.
- **TypeScript – `packages/core/`**: agent loop, provider, tools, skill, memori, MCP, server.
- **JS + CSS – `ui/`**: antarmuka web; layout grid/flex, glassmorphism, tema lewat CSS variables, transisi halus.

## Desktop (Tauri)

```bash
npm run build
cargo install tauri-cli --version "^2"
cd src-tauri && cargo tauri dev        # atau: cargo tauri build
```
Butuh Node di PATH pada mesin pengguna (sidecar dijalankan dengan `node`). Di Linux perlu paket webkit2gtk (lihat dokumentasi Tauri v2). Ikon macOS: `cargo tauri icon assets/logo.png`.

## Keamanan

- Server hanya bind `127.0.0.1` dan menolak request dengan header `Origin` asing; set `NUSAGENT_TOKEN` untuk mewajibkan token (`?token=` / header `x-nusagent-token`).
- Konten web dari `kitesurf` diperlakukan sebagai data, bukan perintah (prompt injection tetap risiko; biarkan persetujuan tool aktif).
- Jangan commit API key. `.env` sudah di-ignore.

## Batasan saat ini (v0.1)

Respons model belum *streaming* (tampil setelah selesai per langkah); kitesurf membaca HTML statis (tanpa JavaScript/headless browser); memori berupa JSON sederhana tanpa pencarian semantik; versi desktop (Tauri) belum diuji build di lingkungan pengembangan ini.

## Tes

`npm test` menjalankan smoke test TypeScript (agent loop, skill on/off, MCP, memori) dan unit test Rust.

Lisensi: MIT

## Windows & VPS / bridge

- Windows CMD: `set NUSAGENT_API_KEY=...` (bukan `export`). PowerShell: `$env:NUSAGENT_API_KEY="..."`. Atau tulis `~/.nusagent/config.json` (`apiKey`, `baseUrl`, `model`).
- Mode satu-kali untuk skrip/bridge: `NUSAGENT_AUTO_APPROVE=1 node packages/core/dist/run.js "tujuan"` (tool `ask_user` otomatis memilih opsi pertama).
- Server di port publik: `HOST=0.0.0.0 NUSAGENT_TOKEN=<token-kuat> PORT=8787 node packages/core/dist/server.js`. Tanpa token, server menolak start. Asal lintas-origin (mis. dashboard lain) harus didaftarkan: `NUSAGENT_ALLOWED_ORIGINS=https://domain-kamu`.
