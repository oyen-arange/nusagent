// NUSAgent UI — vanilla JS, tanpa build. Bicara dengan server lokal lewat SSE + fetch.
const $ = (s) => document.querySelector(s);
const log = $("#log"), input = $("#input"), send = $("#send"), stop = $("#stop");
const TOKEN = new URLSearchParams(location.search).get("token") || "";
const H = { "content-type": "application/json", ...(TOKEN && { "x-nusagent-token": TOKEN }) };
const post = (p, b) => fetch(p, { method: "POST", headers: H, body: JSON.stringify(b ?? {}) });
let busy = false, confirmId = null;

const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function md(src) { // renderer Markdown mini; HTML di-escape dulu → aman
  const out = []; let list = false, code = null;
  const inl = (t) => esc(t).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
  const close = () => { if (list) { out.push("</ul>"); list = false; } };
  for (const line of src.split("\n")) {
    if (line.trim().startsWith("```")) { if (code === null) { close(); code = []; } else { out.push(`<pre><code>${esc(code.join("\n"))}</code></pre>`); code = null; } continue; }
    if (code) { code.push(line); continue; }
    const h = /^(#{1,4})\s+(.*)/.exec(line), li = /^\s*[-*]\s+(.*)/.exec(line);
    if (li) { if (!list) { out.push("<ul>"); list = true; } out.push(`<li>${inl(li[1])}</li>`); continue; }
    close();
    if (h) out.push(`<h4>${inl(h[2])}</h4>`); else if (line.trim()) out.push(`<p>${inl(line)}</p>`);
  }
  if (code) out.push(`<pre><code>${esc(code.join("\n"))}</code></pre>`);
  close(); return out.join("");
}

function add(cls, html, text) {
  const d = document.createElement("div"); d.className = "msg " + cls;
  if (text !== undefined) d.textContent = text; else d.innerHTML = html;
  log.append(d); log.scrollTop = log.scrollHeight; return d;
}
function setBusy(b) { busy = b; send.disabled = b; stop.hidden = !b; }

function renderSkills(list) {
  const ul = $("#skills"); ul.replaceChildren();
  for (const k of list) {
    const li = document.createElement("li"); li.dataset.on = k.on;
    li.innerHTML = `<b>${esc(k.name)}</b><span>${esc(k.description)}</span><button class="switch" role="switch" aria-checked="${k.on}" aria-label="Skill ${esc(k.name)}"></button>`;
    li.querySelector("button").onclick = () => !busy && post("/api/prompt", { text: `/skill ${k.name} ${k.on ? "off" : "on"}` });
    ul.append(li);
  }
}

function showAsk(e) {
  const box = document.createElement("div"); box.className = "ask";
  const done = (v) => { box.remove(); add("user", "", "↳ " + v); post("/api/answer", { id: e.id, value: v }); };
  box.innerHTML = `<p>${esc(e.question)}</p><div class="chips"></div><form class="free"><input placeholder="…atau ketik jawaban sendiri"><button type="submit">OK</button></form>`;
  e.options.forEach((o) => { const b = document.createElement("button"); b.type = "button"; b.textContent = o; b.onclick = () => done(o); box.querySelector(".chips").append(b); });
  box.querySelector("form").onsubmit = (ev) => { ev.preventDefault(); const v = box.querySelector("input").value.trim(); if (v) done(v); };
  log.append(box); log.scrollTop = log.scrollHeight;
}

const tools = new Map();
function onEvent(e) {
  switch (e.type) {
    case "ready": $("#model").textContent = `${e.model} · ${e.provider}`; $("#cwd").textContent = e.cwd; $("#cwd").title = e.cwd; renderSkills(e.skills);
      if (!e.hasKey) add("err", "", "API key belum diset. Jalankan ulang dengan NUSAGENT_API_KEY=..."); break;
    case "skills": renderSkills(e.skills); break;
    case "text": add("bot", md(e.text)); break;
    case "tool_start": { const d = add("tool run", `<i>◌</i><span>${esc(e.name)} ${esc(JSON.stringify(e.args).slice(0, 110))}</span>`); tools.set(e.id, d); break; }
    case "tool_end": { const d = tools.get(e.id); if (d) { d.classList.remove("run"); const i = d.querySelector("i"); i.textContent = e.error ? "✗" : "✓"; i.className = e.error ? "bad" : "ok"; } if (e.error) add("err", "", e.output.slice(0, 300)); break; }
    case "info": add("info", "", e.text); break;
    case "error": add("err", "", e.text); break;
    case "ask": showAsk(e); break;
    case "confirm": confirmId = e.id; $("#confirm-msg").textContent = e.message; $("#confirm").showModal(); break;
    case "done": setBusy(false); input.focus(); break;
  }
}
const es = new EventSource("/api/events" + (TOKEN ? `?token=${TOKEN}` : ""));
es.onmessage = (m) => onEvent(JSON.parse(m.data));
es.onerror = () => add("err", "", "Koneksi ke server terputus. Mencoba lagi…");

const answerConfirm = (v) => { $("#confirm").close(); post("/api/answer", { id: confirmId, value: v }); };
$("#yes").onclick = () => answerConfirm(true); $("#no").onclick = () => answerConfirm(false);
$("#confirm").addEventListener("cancel", () => post("/api/answer", { id: confirmId, value: false }));

$("#composer").onsubmit = (ev) => {
  ev.preventDefault(); const t = input.value.trim(); if (!t || busy) return;
  input.value = ""; input.style.height = "auto"; add("user", "", t); setBusy(true); post("/api/prompt", { text: t });
};
input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("#composer").requestSubmit(); } });
input.addEventListener("input", () => { input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight, 200) + "px"; });
stop.onclick = () => post("/api/cancel");

// tema: otomatis → terang → gelap (disimpan di localStorage bila tersedia)
const modes = ["auto", "light", "dark"], label = { auto: "otomatis", light: "terang", dark: "gelap" };
let mode = (() => { try { return localStorage.getItem("nusa-theme") || "auto"; } catch { return "auto"; } })();
function applyTheme() { mode === "auto" ? document.documentElement.removeAttribute("data-theme") : (document.documentElement.dataset.theme = mode); $("#theme").textContent = "Tema: " + label[mode]; try { localStorage.setItem("nusa-theme", mode); } catch {} }
$("#theme").onclick = () => { mode = modes[(modes.indexOf(mode) + 1) % 3]; applyTheme(); };
applyTheme();
