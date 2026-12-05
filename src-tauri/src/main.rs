//! Backend desktop NUSAgent (Tauri 2): jendela, logging, konfigurasi display (X11/Wayland, WSL),
//! dan manajemen sidecar server lokal (spawn, pantau stdout/stderr, kill saat keluar).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{BufRead, BufReader, Read};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};

struct Sidecar(Mutex<Option<Child>>);

fn log(level: &str, msg: &str) { eprintln!("[nusagent-desktop][{level}] {msg}"); }

/// Linux: atur backend GTK/WebKit agar stabil di Wayland/X11 sebelum jendela dibuat.
#[cfg(target_os = "linux")]
fn configure_display() {
    let wayland = std::env::var_os("WAYLAND_DISPLAY").is_some();
    let x11 = std::env::var_os("DISPLAY").is_some();
    log("info", &format!("display: wayland={wayland} x11={x11}"));
    if std::env::var_os("GDK_BACKEND").is_none() {
        if wayland { std::env::set_var("GDK_BACKEND", "wayland,x11"); } else if x11 { std::env::set_var("GDK_BACKEND", "x11"); }
    }
    // Hindari layar kosong pada beberapa driver GPU (NVIDIA/Wayland)
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() { std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1"); }
}
#[cfg(not(target_os = "linux"))]
fn configure_display() {}

/// Dalam WSL, jalur Windows (C:\...) harus diubah ke /mnt/c/...
fn normalize_path(p: &str) -> String {
    let b = p.as_bytes();
    if cfg!(target_os = "linux") && b.len() >= 2 && b[1] == b':' && (b[0] as char).is_ascii_alphabetic() {
        return format!("/mnt/{}/{}", (b[0] as char).to_ascii_lowercase(), p[2..].replace('\\', "/").trim_start_matches('/'));
    }
    p.to_string()
}

fn find_node() -> Option<PathBuf> {
    let name = if cfg!(windows) { "node.exe" } else { "node" };
    std::env::split_paths(&std::env::var_os("PATH")?).map(|d| d.join(name)).find(|p| p.is_file())
}

fn free_port() -> u16 { TcpListener::bind("127.0.0.1:0").and_then(|l| l.local_addr()).map(|a| a.port()).unwrap_or(4096) }

fn wait_ready(port: u16, secs: u64) -> bool {
    let addr: SocketAddr = ([127, 0, 0, 1], port).into();
    let end = Instant::now() + Duration::from_secs(secs);
    while Instant::now() < end {
        if TcpStream::connect_timeout(&addr, Duration::from_millis(200)).is_ok() { return true; }
        std::thread::sleep(Duration::from_millis(100));
    }
    false
}

fn pipe<R: Read + Send + 'static>(r: R, tag: &'static str) {
    std::thread::spawn(move || for l in BufReader::new(r).lines().map_while(Result::ok) { log(tag, &l); });
}

fn start_sidecar(app: &tauri::AppHandle, port: u16) -> Result<Child, String> {
    let node = find_node().ok_or("Node.js (>= 20) tidak ditemukan di PATH")?;
    let res = app.path().resource_dir().map_err(|e| e.to_string())?;
    let server = res.join("core/server.js");
    if !server.is_file() { return Err(format!("sidecar tidak ada: {}", server.display())); }
    let cwd = std::env::var("NUSAGENT_CWD").map(|p| normalize_path(&p)).ok()
        .or_else(|| app.path().home_dir().ok().map(|p| p.to_string_lossy().into_owned())).unwrap_or_else(|| ".".into());
    log("info", &format!("spawn: {} {} (port {port}, cwd {cwd})", node.display(), server.display()));
    let mut child = Command::new(node).arg(&server)
        .env("PORT", port.to_string()).env("NUSAGENT_CWD", &cwd)
        .env("NUSAGENT_UI", res.join("ui")).env("NUSAGENT_ASSETS", res.join("assets"))
        .stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| format!("gagal spawn: {e}"))?;
    if let Some(o) = child.stdout.take() { pipe(o, "sidecar"); }
    if let Some(e) = child.stderr.take() { pipe(e, "sidecar!"); }
    Ok(child)
}

fn main() {
    configure_display();
    let app = tauri::Builder::default()
        .manage(Sidecar(Mutex::new(None)))
        .setup(|app| {
            let port = free_port();
            let child = start_sidecar(app.handle(), port).map_err(|e| { log("error", &e); e })?;
            *app.state::<Sidecar>().0.lock().unwrap() = Some(child);
            if !wait_ready(port, 15) { return Err("server lokal tidak merespons dalam 15 detik".into()); }
            let url = format!("http://127.0.0.1:{port}/");
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url.parse().unwrap()))
                .title("NUSAgent").inner_size(1200.0, 800.0).min_inner_size(640.0, 480.0).build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("gagal membangun aplikasi NUSAgent");

    app.run(|h, e| {
        if let RunEvent::Exit = e {
            if let Some(mut c) = h.state::<Sidecar>().0.lock().unwrap().take() { let _ = c.kill(); let _ = c.wait(); log("info", "sidecar dihentikan"); }
        }
    });
}
