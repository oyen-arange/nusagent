//! Terminal UI native (ratatui): chat, pilihan interaktif (ask_user), konfirmasi tool, status skill.
use crossterm::event::{self, Event, KeyCode, KeyEventKind, KeyModifiers};
use crossterm::execute;
use crossterm::terminal::{disable_raw_mode, enable_raw_mode, EnterAlternateScreen, LeaveAlternateScreen};
use ratatui::prelude::*;
use ratatui::widgets::{Block, Borders, Clear, List, ListItem, ListState, Paragraph};
use serde_json::{json, Value};
use std::io;
use std::sync::mpsc::TryRecvError;
use std::time::Duration;

use crate::sidecar::Sidecar;
use crate::util;

const BLUE: Color = Color::Rgb(56, 189, 248);
const DEEP: Color = Color::Rgb(14, 116, 200);
const DIM: Color = Color::Rgb(120, 140, 165);

enum Entry {
    User(String),
    Text(String),
    Tool { id: String, name: String, summary: String, state: u8 }, // 0 jalan, 1 ok, 2 gagal
    Info(String),
    Err(String),
}

struct Ask { id: String, question: String, options: Vec<String>, sel: usize }
struct Confirm { id: String, message: String }

struct App {
    entries: Vec<Entry>,
    input: String,
    busy: bool,
    skills: Vec<(String, bool)>,
    model: String,
    cwd: String,
    ask: Option<Ask>,
    confirm: Option<Confirm>,
    scroll: usize,
    tick: usize,
    quit: bool,
}

fn s<'a>(v: &'a Value, k: &str) -> &'a str { v.get(k).and_then(Value::as_str).unwrap_or("") }

fn summarize(name: &str, args: &Value) -> String {
    let pick = if name == "bash" { "command" } else if args.get("path").is_some() { "path" } else if args.get("url").is_some() { "url" } else if args.get("query").is_some() { "query" } else { "" };
    let t = if pick.is_empty() { args.to_string() } else { s(args, pick).to_string() };
    t.chars().take(90).collect::<String>().replace('\n', " ")
}

fn on_event(app: &mut App, v: Value) {
    match s(&v, "type") {
        "ready" => {
            app.model = s(&v, "model").into();
            app.cwd = s(&v, "cwd").into();
            set_skills(app, &v["skills"]);
            if v["hasKey"] == json!(false) {
                app.entries.push(Entry::Err("API key belum diset. export NUSAGENT_API_KEY=... lalu jalankan ulang.".into()));
            }
        }
        "skills" => set_skills(app, &v["skills"]),
        "text" => app.entries.push(Entry::Text(s(&v, "text").into())),
        "tool_start" => app.entries.push(Entry::Tool { id: s(&v, "id").into(), name: s(&v, "name").into(), summary: summarize(s(&v, "name"), &v["args"]), state: 0 }),
        "tool_end" => {
            let err = v["error"] == json!(true);
            for e in app.entries.iter_mut().rev() {
                if let Entry::Tool { id, state, .. } = e { if id == s(&v, "id") { *state = if err { 2 } else { 1 }; break; } }
            }
            if err { app.entries.push(Entry::Err(s(&v, "output").chars().take(300).collect())); }
        }
        "ask" => {
            let options = v["options"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
            app.ask = Some(Ask { id: s(&v, "id").into(), question: s(&v, "question").into(), options, sel: 0 });
        }
        "confirm" => app.confirm = Some(Confirm { id: s(&v, "id").into(), message: s(&v, "message").into() }),
        "info" => app.entries.push(Entry::Info(s(&v, "text").into())),
        "error" => app.entries.push(Entry::Err(s(&v, "text").into())),
        "done" => app.busy = false,
        "sidecar_exit" => { app.entries.push(Entry::Err("sidecar berhenti.".into())); app.busy = false; }
        _ => {}
    }
    app.scroll = 0;
}

fn set_skills(app: &mut App, v: &Value) {
    if let Some(a) = v.as_array() {
        app.skills = a.iter().map(|k| (s(k, "name").to_string(), k["on"] == json!(true))).collect();
    }
}

fn on_key(app: &mut App, side: &mut Sidecar, code: KeyCode, mods: KeyModifiers) {
    if mods.contains(KeyModifiers::CONTROL) && matches!(code, KeyCode::Char('c') | KeyCode::Char('d')) { app.quit = true; return; }

    if let Some(c) = app.confirm.take() {
        match code {
            KeyCode::Char('y') | KeyCode::Char('Y') | KeyCode::Enter => side.answer(&c.id, json!(true)),
            KeyCode::Char('n') | KeyCode::Char('N') | KeyCode::Esc => side.answer(&c.id, json!(false)),
            _ => app.confirm = Some(c),
        }
        return;
    }

    if let Some(a) = app.ask.as_mut() {
        let n = a.options.len();
        match code {
            KeyCode::Up => a.sel = (a.sel + n.saturating_sub(1)) % n.max(1),
            KeyCode::Down => a.sel = (a.sel + 1) % n.max(1),
            KeyCode::Esc => { let id = a.id.clone(); app.ask = None; side.answer(&id, json!("")); }
            KeyCode::Enter => {
                let ans = if app.input.trim().is_empty() { a.options.get(a.sel).cloned().unwrap_or_default() } else { std::mem::take(&mut app.input) };
                let id = a.id.clone();
                app.entries.push(Entry::User(format!("↳ {ans}")));
                app.ask = None;
                side.answer(&id, json!(ans));
            }
            KeyCode::Char(c) if c.is_ascii_digit() && app.input.is_empty() && c != '0' && (c as usize - '0' as usize) <= n => {
                a.sel = c as usize - '1' as usize;
            }
            KeyCode::Char(c) => app.input.push(c),
            KeyCode::Backspace => { app.input.pop(); }
            _ => {}
        }
        return;
    }

    match code {
        KeyCode::Enter => {
            let t = app.input.trim().to_string();
            if t.is_empty() || app.busy { return; }
            app.input.clear();
            if t == "/exit" || t == "/quit" { app.quit = true; return; }
            app.entries.push(Entry::User(t.clone()));
            app.busy = true;
            side.prompt(&t);
        }
        KeyCode::Esc => { if app.busy { side.cancel(); } }
        KeyCode::Backspace => { app.input.pop(); }
        KeyCode::PageUp => app.scroll += 8,
        KeyCode::PageDown => app.scroll = app.scroll.saturating_sub(8),
        KeyCode::Char(c) => app.input.push(c),
        _ => {}
    }
}

fn render_entries(app: &App, w: usize) -> Vec<Line<'static>> {
    let mut out: Vec<Line<'static>> = vec![];
    for e in &app.entries {
        let lines: Vec<Line<'static>> = match e {
            Entry::User(t) => t.lines().enumerate().map(|(i, l)| Line::from(vec![
                Span::styled(if i == 0 { "› " } else { "  " }, Style::default().fg(BLUE).bold()),
                Span::styled(l.to_string(), Style::default().bold()),
            ])).collect(),
            Entry::Text(t) => util::markdown(t),
            Entry::Tool { name, summary, state, .. } => {
                let (sym, col) = match state { 0 => ("◌", DIM), 1 => ("✓", Color::Green), _ => ("✗", Color::Red) };
                vec![Line::from(vec![Span::styled(format!("  {sym} {name} "), Style::default().fg(col)), Span::styled(summary.clone(), Style::default().fg(DIM))])]
            }
            Entry::Info(t) => t.lines().map(|l| Line::from(Span::styled(l.to_string(), Style::default().fg(BLUE).italic()))).collect(),
            Entry::Err(t) => t.lines().map(|l| Line::from(Span::styled(format!("! {l}"), Style::default().fg(Color::Red)))).collect(),
        };
        for l in lines { out.extend(util::wrap_line(l, w)); }
        out.push(Line::from(""));
    }
    out
}

fn center(area: Rect, w: u16, h: u16) -> Rect {
    let w = w.min(area.width); let h = h.min(area.height);
    Rect { x: area.x + (area.width - w) / 2, y: area.y + (area.height - h) / 2, width: w, height: h }
}

fn draw(f: &mut Frame, app: &App) {
    let rows = Layout::vertical([Constraint::Length(2), Constraint::Min(3), Constraint::Length(3), Constraint::Length(1)]).split(f.size());

    // header
    let mut hs = vec![
        Span::styled(" N ", Style::default().bg(DEEP).fg(Color::White).bold()),
        Span::styled(" NUSAgent ", Style::default().fg(BLUE).bold()),
        Span::styled(format!("{} ", app.model), Style::default().fg(DIM)),
    ];
    for (n, on) in &app.skills {
        hs.push(Span::styled(format!(" {}{}", if *on { "●" } else { "○" }, n), Style::default().fg(if *on { BLUE } else { DIM })));
    }
    f.render_widget(Paragraph::new(vec![Line::from(hs), Line::from(Span::styled(format!(" {}", app.cwd), Style::default().fg(DIM)))]), rows[0]);

    // pesan
    let area = rows[1];
    let lines = render_entries(app, area.width.saturating_sub(1) as usize);
    let h = area.height as usize;
    let max = lines.len().saturating_sub(h);
    let top = max.saturating_sub(app.scroll.min(max));
    f.render_widget(Paragraph::new(lines).scroll((top as u16, 0)), area);

    // input
    let title = if app.busy { format!(" {} bekerja… (Esc batal) ", ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"][app.tick % 10]) } else { " /help · /skill · PgUp/PgDn gulir · Ctrl+C keluar ".to_string() };
    let ib = Block::default().borders(Borders::ALL).border_style(Style::default().fg(if app.busy { DIM } else { BLUE })).title(title);
    f.render_widget(Paragraph::new(app.input.as_str()).block(ib), rows[2]);
    if app.ask.is_none() && app.confirm.is_none() {
        let x = rows[2].x + 1 + app.input.chars().count() as u16;
        f.set_cursor(x.min(rows[2].right().saturating_sub(2)), rows[2].y + 1);
    }

    // status
    let st = if app.ask.is_some() { " ↑↓/1-9 pilih · Enter OK · ketik jawaban bebas · Esc lewati" } else if app.confirm.is_some() { " y = izinkan · n = tolak" } else { " NUSAgent · Artificial Intelligence Platform" };
    f.render_widget(Paragraph::new(st).style(Style::default().fg(DIM)), rows[3]);

    // popup
    if let Some(a) = &app.ask {
        let r = center(f.size(), 70, a.options.len() as u16 + 6);
        f.render_widget(Clear, r);
        let blk = Block::default().borders(Borders::ALL).border_style(Style::default().fg(BLUE)).title(" NUSAgent bertanya ");
        let inner = blk.inner(r);
        f.render_widget(blk, r);
        let parts = Layout::vertical([Constraint::Length(2), Constraint::Min(1), Constraint::Length(1)]).split(inner);
        f.render_widget(Paragraph::new(a.question.as_str()).style(Style::default().bold()).wrap(ratatui::widgets::Wrap { trim: true }), parts[0]);
        let items: Vec<ListItem> = a.options.iter().enumerate().map(|(i, o)| ListItem::new(format!(" {}. {}", i + 1, o))).collect();
        let mut ls = ListState::default(); ls.select(Some(a.sel));
        f.render_stateful_widget(List::new(items).highlight_style(Style::default().bg(DEEP).fg(Color::White).bold()), parts[1], &mut ls);
        f.render_widget(Paragraph::new(format!(" › {}", app.input)).style(Style::default().fg(DIM)), parts[2]);
    }
    if let Some(c) = &app.confirm {
        let r = center(f.size(), 72, 6);
        f.render_widget(Clear, r);
        let blk = Block::default().borders(Borders::ALL).border_style(Style::default().fg(Color::Yellow)).title(" Izinkan? ");
        f.render_widget(Paragraph::new(vec![Line::from(c.message.clone()), Line::from(""), Line::from(Span::styled("[y] izinkan   [n] tolak", Style::default().fg(Color::Yellow)))]).wrap(ratatui::widgets::Wrap { trim: true }).block(blk), r);
    }
}

pub fn run(cwd: &str) -> Result<(), String> {
    let mut side = Sidecar::spawn(cwd)?;
    enable_raw_mode().map_err(|e| e.to_string())?;
    execute!(io::stdout(), EnterAlternateScreen).map_err(|e| e.to_string())?;
    let _guard = Restore;
    let mut term = Terminal::new(CrosstermBackend::new(io::stdout())).map_err(|e| e.to_string())?;
    let mut app = App { entries: vec![], input: String::new(), busy: false, skills: vec![], model: String::new(), cwd: cwd.into(), ask: None, confirm: None, scroll: 0, tick: 0, quit: false };
    app.entries.push(Entry::Info("Selamat datang di NUSAgent. Ketik tugasmu, atau /help.".into()));

    while !app.quit {
        loop {
            match side.rx.try_recv() { Ok(v) => on_event(&mut app, v), Err(TryRecvError::Empty) => break, Err(TryRecvError::Disconnected) => { app.quit = true; break; } }
        }
        app.tick += 1;
        term.draw(|f| draw(f, &app)).map_err(|e| e.to_string())?;
        if event::poll(Duration::from_millis(60)).map_err(|e| e.to_string())? {
            if let Event::Key(k) = event::read().map_err(|e| e.to_string())? {
                if k.kind == KeyEventKind::Press { on_key(&mut app, &mut side, k.code, k.modifiers); }
            }
        }
    }
    Ok(())
}

struct Restore;
impl Drop for Restore {
    fn drop(&mut self) {
        let _ = disable_raw_mode();
        let _ = execute!(io::stdout(), LeaveAlternateScreen);
    }
}
