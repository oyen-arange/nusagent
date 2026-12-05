//! Manajemen proses sidecar: spawn core Node, pantau stdout/stderr, kirim perintah, kill saat selesai.
use serde_json::Value;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::thread;

use crate::util;

pub struct Sidecar {
    child: Child,
    stdin: ChildStdin,
    pub rx: Receiver<Value>,
}

impl Sidecar {
    pub fn spawn(cwd: &str) -> Result<Sidecar, String> {
        let node = util::which("node").ok_or("Node.js tidak ditemukan di PATH (butuh Node >= 20). Jalankan: nusagent doctor")?;
        let core = util::find_core("rpc.js").ok_or("core TypeScript tidak ditemukan. Jalankan `npm run build` di packages/core atau set NUSAGENT_CORE")?;
        let mut child = Command::new(node)
            .arg(&core).arg(cwd)
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped())
            .spawn().map_err(|e| format!("gagal spawn sidecar: {e}"))?;
        let stdin = child.stdin.take().ok_or("stdin sidecar tidak tersedia")?;
        let stdout = child.stdout.take().ok_or("stdout sidecar tidak tersedia")?;
        let stderr = child.stderr.take().ok_or("stderr sidecar tidak tersedia")?;
        let (tx, rx) = mpsc::channel();

        let tx_out = tx.clone();
        thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if let Ok(v) = serde_json::from_str::<Value>(&line) { if tx_out.send(v).is_err() { break; } }
            }
            let _ = tx_out.send(serde_json::json!({"type":"sidecar_exit"}));
        });
        thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                let _ = tx.send(serde_json::json!({"type":"error","text":format!("[sidecar] {line}")}));
            }
        });
        Ok(Sidecar { child, stdin, rx })
    }

    pub fn send(&mut self, v: Value) {
        let _ = writeln!(self.stdin, "{v}");
        let _ = self.stdin.flush();
    }
    pub fn prompt(&mut self, text: &str) { self.send(serde_json::json!({"type":"prompt","text":text})); }
    pub fn answer(&mut self, id: &str, value: Value) { self.send(serde_json::json!({"type":"answer","id":id,"value":value})); }
    pub fn cancel(&mut self) { self.send(serde_json::json!({"type":"cancel"})); }
}

impl Drop for Sidecar {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
