// /admin/destek: the owner's inbox for the help chat (Turkish, the owner's language).
// Plain HTML, one stylesheet and one script, all served by this Worker under /admin/destek/.

const escapeHtml = (text) =>
  String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const page = (title, body, { script = false } = {}) => `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${escapeHtml(title)} · NARLI DIGITAL</title>
<link rel="stylesheet" href="/admin/destek/app.css?v=2">
${script ? '<script src="/admin/destek/app.js?v=1" defer></script>' : ""}
</head>
<body>
${body}
</body>
</html>`;

const brand = `<p class="brand"><strong>NARLI</strong> <span>DIGITAL</span> · Sohbet kutusu</p>`;

export function loginPage(maskedEmail) {
  return page("Giriş", `<main class="card narrow">
${brand}
<h1>Giriş</h1>
<p>Şifre yok: giriş linkini e-postana gönderiyoruz${maskedEmail ? ` (<strong>${escapeHtml(maskedEmail)}</strong>)` : ""}. Link 15 dakika geçerli ve tek kullanımlık.</p>
<form method="post" action="/admin/destek/link"><button type="submit">Giriş linkini gönder</button></form>
</main>`);
}

export function confirmLoginPage(token) {
  return page("Giriş", `<main class="card narrow">
${brand}
<h1>Giriş yap</h1>
<p>Bu cihazda 30 gün açık kalır.</p>
<form method="post" action="/admin/destek/login"><input type="hidden" name="t" value="${escapeHtml(token)}"><button type="submit">Giriş yap</button></form>
</main>`);
}

export function messagePage(title, text, link = { href: "/admin/destek", label: "Geri" }) {
  return page(title, `<main class="card narrow">
${brand}
<h1>${escapeHtml(title)}</h1>
<p>${escapeHtml(text)}</p>
<p><a href="${escapeHtml(link.href)}">${escapeHtml(link.label)}</a></p>
</main>`);
}

export function inboxPage() {
  return page("Sohbet kutusu", `<header class="top">
${brand}
<div class="top-actions"><a href="/admin/destek/studio">Website-Studio siparişleri</a><form method="post" action="/admin/destek/logout"><button type="submit" class="ghost">Çıkış</button></form></div>
</header>
<main class="inbox">
<section class="list" aria-label="Sohbetler"><p class="hint" id="list-empty">Henüz sohbet yok.</p><ul id="threads"></ul></section>
<section class="thread" id="thread" aria-live="polite"><p class="hint">Soldan bir sohbet seç.</p></section>
</main>`, { script: true });
}

export const ADMIN_CSS = `
*{box-sizing:border-box}
body{margin:0;background:#f4f7fb;color:#11213a;font:15px/1.5 Inter,"Segoe UI",system-ui,sans-serif}
a{color:#087b6d}
button{font:inherit;cursor:pointer;border:0;border-radius:10px;padding:9px 16px;background:#4cd7c3;color:#06151b;font-weight:700}
button.ghost{background:#fff;border:1px solid #d4dde8;color:#11213a;font-weight:600}
button.danger{background:#fff;border:1px solid #f0c4c4;color:#a32424;font-weight:600}
button:disabled{opacity:.6;cursor:default}
.brand{margin:0;font-size:13px;letter-spacing:.12em;color:#55657a}.brand strong{color:#11213a}.brand span{color:#087b6d;font-weight:700}
.card{background:#fff;border:1px solid #dfe6ef;border-radius:18px;padding:28px;box-shadow:0 14px 36px rgba(16,38,67,.07)}
.narrow{max-width:460px;margin:12vh auto;}
.narrow h1{margin:14px 0 8px;font-size:24px}
.top{display:flex;justify-content:space-between;align-items:center;padding:14px 20px;background:#fff;border-bottom:1px solid #dfe6ef}
.top-actions{display:flex;align-items:center;gap:16px}.top-actions a{font-weight:600;text-decoration:none}
.inbox{display:grid;grid-template-columns:minmax(260px,340px) 1fr;gap:16px;padding:16px;height:calc(100vh - 66px)}
.list,.thread{background:#fff;border:1px solid #dfe6ef;border-radius:16px;overflow:auto}
.list ul{list-style:none;margin:0;padding:6px}
.list li button{display:block;width:100%;text-align:left;background:none;color:inherit;font-weight:400;padding:10px 12px;border-radius:10px}
.list li button:hover{background:#f4f7fb}.list li button[aria-current="true"]{background:#eef8f6}
.row{display:flex;justify-content:space-between;gap:8px;font-size:13px;color:#55657a}
.who{font-weight:700;color:#11213a;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.snip{font-size:13px;color:#55657a;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.badge{display:inline-block;font-size:11px;font-weight:700;border-radius:99px;padding:1px 8px;background:#eef3f8;color:#55657a}
.badge.new,.badge.waiting{background:#ffe9c7;color:#7a4a00}.badge.answered{background:#e3f6f2;color:#087b6d}
.hint{padding:16px;color:#55657a}
.thread{display:flex;flex-direction:column}
.thread-head{padding:14px 18px;border-bottom:1px solid #e6edf3;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center}
.thread-head h2{margin:0;font-size:17px}.meta{font-size:13px;color:#55657a}
.actions{display:flex;gap:8px}
.messages{flex:1;overflow:auto;padding:18px;display:flex;flex-direction:column;gap:10px}
.msg{max-width:78%;padding:10px 14px;border-radius:14px;white-space:pre-wrap;word-wrap:break-word}
.msg.customer{background:#f1f4f8;align-self:flex-start;border-bottom-left-radius:4px}
.msg.team{background:#dff5f0;align-self:flex-end;border-bottom-right-radius:4px}
.msg time{display:block;font-size:11px;color:#6b7a8d;margin-top:4px}
.reply{border-top:1px solid #e6edf3;padding:12px 18px;display:grid;gap:8px}
.reply textarea{width:100%;min-height:90px;resize:vertical;border:1px solid #d4dde8;border-radius:12px;padding:10px 12px;font:inherit}
.reply .bar{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}
.status{font-size:13px;color:#55657a}.status.warn{color:#8a4b00}
@media (max-width:760px){.inbox{grid-template-columns:1fr;height:auto}.list{max-height:40vh}.thread{min-height:70vh}}
`;

export const ADMIN_JS = `
"use strict";
(() => {
  const STATES = { new: "Yeni", waiting: "Cevap bekliyor", answered: "Cevaplandı", closed: "Kapalı" };
  const listEl = document.getElementById("threads");
  const emptyEl = document.getElementById("list-empty");
  const threadEl = document.getElementById("thread");
  let current = new URLSearchParams(location.search).get("t");
  let lastRender = "";
  let draft = "";

  const el = (tag, attrs = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") node.className = v; else if (k.startsWith("on")) node.addEventListener(k.slice(2), v); else node.setAttribute(k, v);
    }
    for (const child of children) if (child != null) node.append(child);
    return node;
  };
  const when = (ms) => new Date(ms).toLocaleString("tr-TR", { dateStyle: "short", timeStyle: "short" });
  const api = async (path, options = {}) => {
    const res = await fetch(path, { credentials: "same-origin", headers: { "Content-Type": "application/json" }, ...options });
    if (res.status === 401) { location.reload(); throw new Error("session"); }
    if (!res.ok) throw new Error("http " + res.status);
    return res.json();
  };

  async function loadList() {
    try {
      const { threads } = await api("/api/admin/support");
      emptyEl.hidden = threads.length > 0;
      listEl.replaceChildren(...threads.map((t) => el("li", {}, el("button", { type: "button", "aria-current": String(t.id === current), onclick: () => open(t.id) },
        el("div", { class: "row" }, el("span", { class: "who" }, t.email), el("span", {}, when(t.updatedAt))),
        el("div", { class: "row" }, el("span", { class: "snip" }, (t.last && t.last.from === "team" ? "Sen: " : "") + (t.last ? t.last.text : "")), el("span", { class: "badge " + t.state }, STATES[t.state] || t.state))))));
    } catch (e) { /* next round */ }
  }

  function open(id) {
    current = id; lastRender = ""; draft = "";
    history.replaceState(null, "", "/admin/destek?t=" + encodeURIComponent(id));
    loadList(); loadThread();
  }

  async function loadThread() {
    if (!current) return;
    let t;
    try { t = await api("/api/admin/support/" + encodeURIComponent(current)); } catch (e) { return; }
    const key = JSON.stringify([t.status, t.messages.length]);
    if (key === lastRender) return;
    lastRender = key;
    const box = threadEl.querySelector("textarea");
    if (box) draft = box.value;
    const messages = el("div", { class: "messages" }, ...t.messages.map((m) => el("div", { class: "msg " + m.from }, m.text, el("time", {}, (m.from === "team" ? "Sen · " : "") + when(m.at)))));
    const textarea = el("textarea", { placeholder: "Cevabını yaz… (Ctrl+Enter ile gönder)", "aria-label": "Cevap" });
    textarea.value = draft;
    const status = el("span", { class: "status" }, t.status === "closed" ? "Sohbet kapalı; cevap yazarsan yeniden açılır." : "Cevap sohbette görünür ve " + t.email + " adresine e-posta olarak gider.");
    const send = el("button", { type: "button" }, "Gönder");
    const doSend = async () => {
      const text = textarea.value.trim();
      if (text.length < 2) return;
      send.disabled = true;
      try {
        const res = await api("/api/admin/support/" + encodeURIComponent(t.id), { method: "POST", body: JSON.stringify({ action: "reply", text }) });
        textarea.value = ""; draft = ""; lastRender = "";
        await loadThread(); loadList();
        const s = threadEl.querySelector(".status");
        if (res.mail && res.mail.sent) { s.textContent = "Gönderildi. Ziyaretçiye e-posta da gitti."; }
        else if (s) {
          s.className = "status warn";
          s.replaceChildren("Cevap sohbette görünüyor ama e-posta gitmedi" + (res.mail && res.mail.error ? " (" + res.mail.error + ")" : "") + ". ",
            res.mail && res.mail.gmail ? el("a", { href: res.mail.gmail, target: "_blank", rel: "noopener" }, "Aynı e-postayı Gmail'de aç") : "");
        }
      } catch (e) { const s = threadEl.querySelector(".status") || status; s.textContent = "Gönderilemedi, tekrar dene."; s.className = "status warn"; }
      send.disabled = false;
    };
    send.addEventListener("click", doSend);
    textarea.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); doSend(); } });
    const toggle = el("button", { type: "button", class: "ghost", onclick: async () => {
      await api("/api/admin/support/" + encodeURIComponent(t.id), { method: "POST", body: JSON.stringify({ action: t.status === "closed" ? "open" : "close" }) });
      lastRender = ""; loadThread(); loadList();
    } }, t.status === "closed" ? "Yeniden aç" : "Kapat");
    const remove = el("button", { type: "button", class: "danger", onclick: async () => {
      if (!confirm("Bu sohbet kalıcı olarak silinsin mi?")) return;
      await api("/api/admin/support/" + encodeURIComponent(t.id), { method: "DELETE" });
      current = null; history.replaceState(null, "", "/admin/destek");
      threadEl.replaceChildren(el("p", { class: "hint" }, "Sohbet silindi.")); loadList();
    } }, "Sil");
    threadEl.replaceChildren(
      el("div", { class: "thread-head" },
        el("div", {}, el("h2", {}, t.email + " · " + t.ref), el("div", { class: "meta" }, (t.lang === "en" ? "İngilizce" : "Almanca") + " · sayfa " + t.page + " · başladı " + when(t.createdAt))),
        el("div", { class: "actions" }, toggle, remove)),
      messages,
      el("div", { class: "reply" }, textarea, el("div", { class: "bar" }, status, send)));
    messages.scrollTop = messages.scrollHeight;
  }

  loadList(); loadThread();
  setInterval(() => { if (!document.hidden) loadList(); }, 15000);
  setInterval(() => { if (!document.hidden) loadThread(); }, 5000);
})();
`;
