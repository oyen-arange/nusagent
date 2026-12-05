//! NUSAgent native CLI: TUI, mode non-interaktif, server lokal, diagnosa.
mod sidecar;
mod tui;
mod util;

use std::env;
use std::process::{exit, Command};

const VERSION: &str = env!("CARGO_PKG_VERSION");

const HELP: &str = "NUSAgent — Artificial Intelligence Platform

PENGGUNAAN
  nusagent                       buka TUI interaktif
  nusagent run [--yes] <prompt>  jalankan sekali (non-interaktif); --yes = izinkan semua tool
  nusagent skill [nama on|off]   daftar / ubah skill (clarify, mcp, kitesurf)
  nusagent serve [port]          server lokal untuk UI web/desktop (default 4096)
  nusagent path <p>              konversi path Windows <-> WSL
  nusagent doctor                cek Node, core, API key, WSL, display
  nusagent --version

DI DALAM TUI: /skill  /skill kitesurf on|off  /memory  /model  /clear  /help";

fn cwd() -> String { env::current_dir().map(|p| p.to_string_lossy().into_owned()).unwrap_or_else(|_| ".".into()) }

fn headless(prompt: &str, yes: bool) -> i32 {
    let mut sc = match sidecar::Sidecar::spawn(&cwd()) { Ok(s) => s, Err(e) => { eprintln!("error: {e}"); return 1; } };
    sc.prompt(prompt);
    let mut code = 0;
    while let Ok(v) = sc.rx.recv() {
        let g = |k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
        match g("type").as_str() {
            "text" | "info" => println!("{}", g("text")),
            "error" => { eprintln!("error: {}", g("text")); code = 1; }
            "tool_start" => eprintln!("  ⚙ {} {}", g("name"), v["args"].to_string().chars().take(100).collect::<String>()),
            "ask" => {
                let first = v["options"].get(0).and_then(|x| x.as_str()).unwrap_or("").to_string();
                eprintln!("  ? {} → {}", g("question"), first);
                sc.answer(&g("id"), serde_json::json!(first));
            }
            "confirm" => {
                eprintln!("  izin {}: {}", if yes { "diberikan" } else { "DITOLAK (pakai --yes)" }, g("message"));
                sc.answer(&g("id"), serde_json::json!(yes));
            }
            "done" => break,
            "sidecar_exit" => { code = 1; break; }
            _ => {}
        }
    }
    code
}

fn serve(port: &str) -> i32 {
    let (Some(node), Some(core)) = (util::which("node"), util::find_core("server.js")) else { eprintln!("Node.js atau core tidak ditemukan. Jalankan: nusagent doctor"); return 1; };
    println!("NUSAgent server → http://127.0.0.1:{port}");
    match Command::new(node).arg(core).env("PORT", port).env("NUSAGENT_CWD", cwd()).status() {
        Ok(s) => s.code().unwrap_or(1),
        Err(e) => { eprintln!("gagal: {e}"); 1 }
    }
}

fn doctor() -> i32 {
    let ok = |b: bool| if b { "✓" } else { "✗" };
    let mut bad = 0;
    match util::which("node") {
        Some(p) => {
            let v = Command::new(&p).arg("-v").output().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default();
            let major: u32 = v.trim_start_matches('v').split('.').next().and_then(|x| x.parse().ok()).unwrap_or(0);
            println!("{} node {} ({})", ok(major >= 20), v, p.display());
            if major < 20 { bad += 1; }
        }
        None => { println!("✗ node tidak ditemukan (butuh >= 20)"); bad += 1; }
    }
    let core = util::find_core("rpc.js");
    println!("{} core: {}", ok(core.is_some()), core.map(|p| p.display().to_string()).unwrap_or("tidak ditemukan — jalankan `npm run build`".into()));
    if core_missing() { bad += 1; }
    let key = ["NUSAGENT_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY"].iter().any(|k| env::var(k).map(|v| !v.is_empty()).unwrap_or(false));
    println!("{} API key (NUSAGENT_API_KEY / OPENAI_API_KEY / ANTHROPIC_API_KEY)", ok(key));
    println!("{} git  {} cargo  {} npm", ok(util::which("git").is_some()), ok(util::which("cargo").is_some()), ok(util::which("npm").is_some()));
    if cfg!(target_os = "linux") {
        println!("• WSL: {}", if util::is_wsl() { "ya" } else { "tidak" });
        let wl = env::var("WAYLAND_DISPLAY").is_ok();
        let x = env::var("DISPLAY").is_ok();
        println!("• Display: {}", match (wl, x) { (true, _) => "Wayland", (_, true) => "X11", _ => "tidak ada (headless; TUI tetap jalan)" });
    }
    if bad > 0 { 1 } else { 0 }
}

fn core_missing() -> bool { util::find_core("rpc.js").is_none() }

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let code = match args.first().map(String::as_str) {
        None => match tui::run(&cwd()) { Ok(_) => 0, Err(e) => { eprintln!("error: {e}"); 1 } },
        Some("-h") | Some("--help") | Some("help") => { println!("{HELP}"); 0 }
        Some("-V") | Some("--version") | Some("version") => { println!("nusagent {VERSION}"); 0 }
        Some("doctor") => doctor(),
        Some("path") => { // konversi path Windows <-> WSL
            let p = args.get(1).cloned().unwrap_or_default();
            println!("{}", if p.contains(':') && p.contains('\\') || p.chars().nth(1) == Some(':') { util::win_to_wsl(&p) } else { util::wsl_to_win(&p) });
            0
        }
        Some("serve") => serve(args.get(1).map(String::as_str).unwrap_or("4096")),
        Some("skill") | Some("skills") => headless(&format!("/skill {}", args[1..].join(" ")).trim().to_string(), false),
        Some("run") => {
            let yes = args.iter().any(|a| a == "--yes" || a == "-y");
            let prompt = args[1..].iter().filter(|a| *a != "--yes" && *a != "-y").cloned().collect::<Vec<_>>().join(" ");
            if prompt.is_empty() { eprintln!("pakai: nusagent run [--yes] <prompt>"); 2 } else { headless(&prompt, yes) }
        }
        Some(_) => headless(&args.join(" "), false), // `nusagent perbaiki bug X`
    };
    exit(code);
}
