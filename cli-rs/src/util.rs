//! Utilitas sistem & parsing cepat: konversi path Windows<->WSL, cek aplikasi terpasang, parsing Markdown.
use ratatui::style::{Color, Modifier, Style};
use ratatui::text::{Line, Span};
use std::env;
use std::path::{Path, PathBuf};
use unicode_width_shim::width;

/// Lebar tampilan karakter (CJK/emoji = 2) tanpa dependensi tambahan.
mod unicode_width_shim {
    pub fn width(c: char) -> usize {
        let u = c as u32;
        if u == 0 || (0x300..=0x36f).contains(&u) || u == 0x200b { return 0; }
        let wide = (0x1100..=0x115f).contains(&u) || (0x2e80..=0xa4cf).contains(&u) || (0xac00..=0xd7a3).contains(&u)
            || (0xf900..=0xfaff).contains(&u) || (0xfe30..=0xfe6f).contains(&u) || (0xff00..=0xff60).contains(&u)
            || (0x1f300..=0x1faff).contains(&u);
        if wide { 2 } else { 1 }
    }
}

pub fn is_wsl() -> bool {
    std::fs::read_to_string("/proc/version").map(|s| s.to_lowercase().contains("microsoft")).unwrap_or(false)
}

/// `C:\Users\me\x` -> `/mnt/c/Users/me/x`
pub fn win_to_wsl(p: &str) -> String {
    let b = p.as_bytes();
    if b.len() >= 2 && b[1] == b':' && (b[0] as char).is_ascii_alphabetic() {
        let drive = (b[0] as char).to_ascii_lowercase();
        let rest = p[2..].replace('\\', "/");
        let rest = rest.trim_start_matches('/');
        return if rest.is_empty() { format!("/mnt/{drive}") } else { format!("/mnt/{drive}/{rest}") };
    }
    p.replace('\\', "/")
}

/// `/mnt/c/Users/me/x` -> `C:\Users\me\x`
pub fn wsl_to_win(p: &str) -> String {
    if let Some(rest) = p.strip_prefix("/mnt/") {
        let mut it = rest.splitn(2, '/');
        if let (Some(d), tail) = (it.next(), it.next()) {
            if d.len() == 1 && d.chars().all(|c| c.is_ascii_alphabetic()) {
                let tail = tail.unwrap_or("").replace('/', "\\");
                return format!("{}:\\{}", d.to_ascii_uppercase(), tail);
            }
        }
    }
    p.to_string()
}

/// Cari executable di PATH (mendukung PATHEXT di Windows).
pub fn which(name: &str) -> Option<PathBuf> {
    let paths = env::var_os("PATH")?;
    let exts: Vec<String> = if cfg!(windows) {
        env::var("PATHEXT").unwrap_or(".EXE;.CMD;.BAT".into()).split(';').map(|s| s.to_string()).collect()
    } else { vec![String::new()] };
    for dir in env::split_paths(&paths) {
        for e in &exts {
            let p = dir.join(format!("{name}{e}"));
            if p.is_file() { return Some(p); }
        }
    }
    None
}

/// Lokasi core TypeScript (rpc.js / server.js). Urutan: env, di samping binary, repo (dev).
pub fn find_core(file: &str) -> Option<PathBuf> {
    if let Ok(p) = env::var("NUSAGENT_CORE") {
        let p = Path::new(&p).join(file);
        if p.is_file() { return Some(p); }
    }
    let mut cands: Vec<PathBuf> = vec![];
    if let Ok(exe) = env::current_exe() {
        if let Some(d) = exe.parent() {
            cands.push(d.join("core").join(file));
            cands.push(d.join("../core").join(file));
            cands.push(d.join("../share/nusagent/core").join(file));
            cands.push(d.join("../../../packages/core/dist").join(file)); // cli-rs/target/release
            cands.push(d.join("../../packages/core/dist").join(file));
        }
    }
    if let Ok(cwd) = env::current_dir() {
        cands.push(cwd.join("packages/core/dist").join(file));
        cands.push(cwd.join("../packages/core/dist").join(file));
    }
    cands.into_iter().find(|p| p.is_file()).map(|p| p.canonicalize().unwrap_or(p))
}

// ---------- Markdown -> baris ratatui ----------

fn inline(text: &str, base: Style) -> Vec<Span<'static>> {
    let mut out = vec![];
    let mut buf = String::new();
    let (mut bold, mut code) = (false, false);
    let chars: Vec<char> = text.chars().collect();
    let mut i = 0;
    let flush = |buf: &mut String, out: &mut Vec<Span<'static>>, bold: bool, code: bool| {
        if buf.is_empty() { return; }
        let mut st = base;
        if bold { st = st.add_modifier(Modifier::BOLD); }
        if code { st = st.fg(Color::Rgb(125, 211, 252)).bg(Color::Rgb(15, 30, 55)); }
        out.push(Span::styled(std::mem::take(buf), st));
    };
    while i < chars.len() {
        if chars[i] == '`' { flush(&mut buf, &mut out, bold, code); code = !code; i += 1; continue; }
        if !code && chars[i] == '*' && chars.get(i + 1) == Some(&'*') { flush(&mut buf, &mut out, bold, code); bold = !bold; i += 2; continue; }
        buf.push(chars[i]);
        i += 1;
    }
    flush(&mut buf, &mut out, bold, code);
    out
}

pub fn markdown(text: &str) -> Vec<Line<'static>> {
    let mut lines = vec![];
    let mut in_code = false;
    for raw in text.lines() {
        if raw.trim_start().starts_with("```") { in_code = !in_code; continue; }
        if in_code {
            lines.push(Line::from(Span::styled(format!("  {raw}"), Style::default().fg(Color::Rgb(147, 197, 253)))));
        } else if let Some(h) = raw.trim_start().strip_prefix('#') {
            let h = h.trim_start_matches('#').trim();
            lines.push(Line::from(Span::styled(h.to_string(), Style::default().fg(Color::Rgb(56, 189, 248)).add_modifier(Modifier::BOLD))));
        } else if let Some(b) = raw.trim_start().strip_prefix("- ").or_else(|| raw.trim_start().strip_prefix("* ")) {
            let mut sp = vec![Span::styled("  • ", Style::default().fg(Color::Rgb(56, 189, 248)))];
            sp.extend(inline(b, Style::default()));
            lines.push(Line::from(sp));
        } else {
            lines.push(Line::from(inline(raw, Style::default())));
        }
    }
    lines
}

/// Pecah satu baris bergaya menjadi beberapa baris selebar `w` (per karakter, mempertahankan gaya).
pub fn wrap_line(line: Line<'static>, w: usize) -> Vec<Line<'static>> {
    if w == 0 { return vec![line]; }
    let mut out: Vec<Line<'static>> = vec![];
    let mut cur: Vec<Span<'static>> = vec![];
    let mut cw = 0;
    for sp in line.spans {
        let mut buf = String::new();
        for c in sp.content.chars() {
            let cwid = width(c);
            if cw + cwid > w {
                if !buf.is_empty() { cur.push(Span::styled(std::mem::take(&mut buf), sp.style)); }
                out.push(Line::from(std::mem::take(&mut cur)));
                cw = 0;
            }
            buf.push(c);
            cw += cwid;
        }
        if !buf.is_empty() { cur.push(Span::styled(buf, sp.style)); }
    }
    out.push(Line::from(cur));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn path_conversion() {
        assert_eq!(win_to_wsl(r"C:\Users\Me\proj"), "/mnt/c/Users/Me/proj");
        assert_eq!(win_to_wsl(r"D:\"), "/mnt/d");
        assert_eq!(wsl_to_win("/mnt/c/Users/Me/proj"), r"C:\Users\Me\proj");
        assert_eq!(wsl_to_win("/home/me"), "/home/me");
        assert_eq!(wsl_to_win(&win_to_wsl(r"E:\a\b")), r"E:\a\b");
    }

    #[test]
    fn markdown_basic() {
        let l = markdown("# Judul\n- item **tebal**\n```rs\nlet x = 1;\n```\nteks `kode`");
        assert_eq!(l.len(), 4);
        assert_eq!(l[0].spans[0].content, "Judul");
        assert!(l[1].spans.iter().any(|s| s.content == "tebal" && s.style.add_modifier.contains(Modifier::BOLD)));
    }

    #[test]
    fn wrapping_keeps_all_text() {
        let l = Line::from(vec![Span::raw("abcdef"), Span::raw("ghij")]);
        let w = wrap_line(l, 4);
        let s: Vec<String> = w.iter().map(|l| l.spans.iter().map(|s| s.content.to_string()).collect()).collect();
        assert_eq!(s, vec!["abcd", "efgh", "ij"]);
    }
}
