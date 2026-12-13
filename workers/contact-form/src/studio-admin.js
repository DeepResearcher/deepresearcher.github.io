// /admin/destek/studio: the owner's list of paid Website-Studio orders, with how much the studio is used and
// the latest free trials (Turkish, the owner's language).
// Same sign-in as the help-chat inbox (support-routes.js). The design opens on its own page
// (/api/admin/studio/<id>/preview) with the preview frame's CSP; the HTML can be downloaded.
import { desk } from "./desk.js";
import { FRAME_CSP, frameHtml } from "./studio.js";
import { checkSiteUrl } from "./studio-import.js";
import { FREE_PROMPTS, readBody } from "./studio-shop.js";
import { INVITE_PROMPTS, ORDER_STATUSES, currentVersion } from "./studio-store.js";
import { signedIn } from "./support-routes.js";
import { DAY, SITE_URL, newToken, sha256Hex } from "./support-core.js";

const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
const HEADERS = {
  ...NO_STORE,
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};
const SITE_ORIGINS = ["https://www.narli-digital.de", "https://narli-digital.de"];
const ORDER_ID = /^[0-9a-z]{6,10}-[0-9a-f]{12}$/;

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...NO_STORE } });

const PAGE = `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Website-Studio siparişleri · NARLI DIGITAL</title>
<link rel="stylesheet" href="/admin/destek/app.css?v=2">
<link rel="stylesheet" href="/admin/destek/studio.css?v=5">
<script src="/admin/destek/studio.js?v=7" defer></script>
</head>
<body>
<header class="top">
<p class="brand"><strong>NARLI</strong> <span>DIGITAL</span> · Website-Studio siparişleri</p>
<nav class="top-links"><a href="/admin/destek">Sohbet kutusu</a></nav>
</header>
<main class="inbox">
<section class="list" aria-label="Siparişler">
<form class="stats invite-form" id="invite-form">
<h2>${INVITE_PROMPTS} adımlık davet</h2>
<label for="invite-website">Müşterinin web adresi (isteğe bağlı)</label>
<input id="invite-website" name="website" type="text" inputmode="url" maxlength="300" placeholder="www.ornek.de">
<button type="submit">Davet bağlantısı oluştur</button>
<div id="invite-result" hidden>
<label for="invite-link">Davet bağlantısı</label>
<input id="invite-link" type="text" readonly>
<button type="button" class="ghost" id="invite-copy">Bağlantıyı kopyala</button>
</div>
<p class="note" id="invite-status" role="status">Bağlantı 30 gün içinde etkinleştirilebilir ve bir proje açar.</p>
</form>
<div class="stats" id="stats" aria-label="Stüdyo kullanımı"></div>
<p class="hint" id="list-empty">Henüz sipariş yok.</p><ul id="orders"></ul></section>
<section class="thread" id="order" aria-live="polite"><p class="hint">Yükleniyor…</p></section>
</main>
</body>
</html>`;

const CSS = `
.top-links a{font-weight:600;text-decoration:none}
.details{padding:16px 18px;display:grid;gap:14px;overflow:auto}
.facts{display:grid;grid-template-columns:max-content 1fr;gap:6px 14px;margin:0}
.facts dt{color:#55657a}.facts dd{margin:0;white-space:pre-wrap;word-break:break-word}
.box{border:1px solid #e6edf3;border-radius:12px;padding:12px 14px}
.box h3{margin:0 0 8px;font-size:15px}
.chat{margin:0;padding-left:18px;font-size:14px;color:#33445a}
.links{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.links a,.links button{font-size:14px}
select{font:inherit;padding:8px 10px;border:1px solid #d4dde8;border-radius:10px;background:#fff}
.badge.paid{background:#ffe9c7;color:#7a4a00}.badge.submitted{background:#ffd9d9;color:#8a1f1f}
.badge.in_progress{background:#e7eefc;color:#23408e}.badge.published{background:#e3f6f2;color:#087b6d}.badge.refunded{background:#eef3f8;color:#55657a}
.badge.locked{background:#ffe9c7;color:#7a4a00}
.site-form{display:grid;grid-template-columns:max-content 1fr;gap:8px 12px;align-items:center}
.site-form input{font:inherit;padding:7px 9px;border:1px solid #d4dde8;border-radius:10px;min-width:0}
.site-form .links{grid-column:1/-1}
.stats{padding:12px 12px 4px;border-bottom:1px solid #e6edf3}
.stats h2{margin:0 0 8px;font-size:14px}
.tiles{display:grid;grid-template-columns:repeat(2,1fr);gap:6px;margin:0}
.tiles div{border:1px solid #e6edf3;border-radius:10px;padding:6px 8px}
.tiles dt{font-size:12px;color:#55657a}.tiles dd{margin:0;font-size:18px;font-weight:700}
.stats .note{font-size:12px;color:#55657a;margin:8px 0}
.stats button{width:100%;margin-bottom:8px}
.invite-form label{display:block;font-size:13px;margin:6px 0}
.invite-form input{box-sizing:border-box;width:100%;min-width:0;font:inherit;padding:7px 9px;border:1px solid #d4dde8;border-radius:10px;margin-bottom:8px}
.trials{list-style:none;margin:0;padding:0}
.trials li{padding:10px 18px;border-bottom:1px solid #eef3f8;display:grid;gap:4px}
.trials .brief{font-size:14px;color:#33445a;white-space:pre-wrap;word-break:break-word}
`;

const SCRIPT = `
"use strict";
(() => {
  const STATUS = { paid: "Ödendi, bilgi bekleniyor", submitted: "Bilgiler geldi", in_progress: "Çalışılıyor", published: "Yayında", refunded: "İade edildi" };
  const PLAN = { diy: "Kendisi tasarlıyor", service: "Biz tasarlıyoruz" };
  const listEl = document.getElementById("orders");
  const emptyEl = document.getElementById("list-empty");
  const orderEl = document.getElementById("order");
  let current = new URLSearchParams(location.search).get("p");
  const el = (tag, attrs = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") node.className = v; else if (k.startsWith("on")) node.addEventListener(k.slice(2), v); else node.setAttribute(k, v);
    }
    for (const child of children) if (child != null) node.append(child);
    return node;
  };
  const when = (ms) => ms ? new Date(ms).toLocaleString("tr-TR", { dateStyle: "short", timeStyle: "short" }) : "-";
  const euro = (cents) => (cents / 100).toFixed(2).replace(".", ",") + " €";
  const api = async (path, options = {}) => {
    const res = await fetch(path, { credentials: "same-origin", headers: { "Content-Type": "application/json" }, ...options });
    if (res.status === 401) { location.href = "/admin/destek"; throw new Error("session"); }
    if (!res.ok) throw new Error("http " + res.status);
    return res.json();
  };

  const statsEl = document.getElementById("stats");
  const inviteForm = document.getElementById("invite-form");
  const inviteLink = document.getElementById("invite-link");
  const inviteResult = document.getElementById("invite-result");
  const inviteStatus = document.getElementById("invite-status");
  inviteForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = inviteForm.querySelector('button[type="submit"]');
    button.disabled = true;
    inviteStatus.textContent = "Bağlantı oluşturuluyor…";
    try {
      const { link } = await api("/api/admin/studio/invites", {
        method: "POST",
        body: JSON.stringify({ website: inviteForm.elements.website.value }),
      });
      inviteLink.value = link;
      inviteResult.hidden = false;
      inviteStatus.textContent = "Bağlantı hazır. Etkinleştirmek için 30 gün geçerli.";
    } catch (error) {
      inviteStatus.textContent = error.message === "http 400" ? "Geçerli bir web adresi girin." : "Bağlantı oluşturulamadı. Tekrar deneyin.";
    } finally {
      button.disabled = false;
    }
  });
  document.getElementById("invite-copy").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(inviteLink.value);
      inviteStatus.textContent = "Bağlantı kopyalandı.";
    } catch {
      inviteLink.focus();
      inviteLink.select();
      inviteStatus.textContent = "Bağlantıyı seçtim. Kopyalama kısayolunu kullanabilirsiniz.";
    }
  });
  let trials = [];
  let accounts = [];
  let view = "trials";
  const showList = (which) => { view = which; current = null; history.replaceState(null, "", "/admin/destek/studio"); which === "accounts" ? showAccounts() : showTrials(); };

  function showStats(s) {
    const tile = (label, value) => el("div", {}, el("dt", {}, label), el("dd", {}, String(value)));
    statsEl.replaceChildren(
      el("h2", {}, "Stüdyo kullanımı"),
      el("dl", { class: "tiles" },
        tile("Son 24 saat", s.day), tile("Son 7 gün", s.week), tile("Son 30 gün", s.month), tile("Toplam deneme", s.projects),
        tile("KI adımı", s.prompts), tile("Ücretsiz hakkı biten", s.locked), tile("Hesaba kaydedilen proje", s.saved || 0), tile("Ödeme yapan", s.paid)),
      el("h2", {}, "Kayıtlı hesaplar"),
      el("dl", { class: "tiles" },
        tile("Toplam hesap", s.accounts || 0), tile("Son 7 gün", s.accountsWeek || 0), tile("Google ile", s.accountsGoogle || 0), tile("Şifreli", s.accountsPassword || 0)),
      el("p", { class: "note" }, "Bir deneme, ilk KI adımıyla veya davetin etkinleştirilmesiyle başlar. Ödenmemiş denemeler " + s.keepDays + " gün dokunulmazsa silinir. Bir hesap hem Google hem şifre kullanabilir."),
      el("button", { type: "button", class: "ghost", onclick: () => showList("trials") }, "Ücretsiz denemeleri göster"),
      el("button", { type: "button", class: "ghost", onclick: () => showList("accounts") }, "Hesapları göster"));
  }

  function showAccounts() {
    const how = (a) => [a.google ? "Google" : "", a.password ? "Şifre" : "", !a.google && !a.password ? "E-posta linki" : ""].filter(Boolean).join(" + ");
    orderEl.replaceChildren(
      el("div", { class: "thread-head" }, el("div", {}, el("h2", {}, "Kayıtlı hesaplar"), el("div", { class: "meta" }, "En yeniler üstte, en fazla 50"))),
      accounts.length
        ? el("ul", { class: "trials" }, ...accounts.map((a) => el("li", {},
          el("div", { class: "row" }, el("span", { class: "meta" }, when(a.createdAt) + " · " + how(a) + " · " + a.projects + " proje"),
            a.verified ? null : el("span", { class: "badge locked" }, "E-posta doğrulanmadı")),
          el("div", { class: "brief" }, a.email))))
        : el("p", { class: "hint" }, "Henüz kayıtlı hesap yok."));
  }

  function showTrials() {
    orderEl.replaceChildren(
      el("div", { class: "thread-head" }, el("div", {}, el("h2", {}, "Ücretsiz denemeler"), el("div", { class: "meta" }, "En yeniler üstte, en fazla 50"))),
      trials.length
        ? el("ul", { class: "trials" }, ...trials.map((t) => el("li", {},
          el("div", { class: "row" }, el("span", { class: "meta" }, when(t.createdAt) + " · " + t.prompts + " KI adımı" + (t.versions ? " · " + t.versions + " versiyon" : "")),
            t.locked ? el("span", { class: "badge locked" }, "Hakkı bitti") : null),
          el("div", { class: "brief" }, t.brief || "(açıklama kaydedilmemiş)"),
          t.owner ? el("div", { class: "meta" }, "Kaydettiği e-posta: " + t.owner) : null,
          t.versions ? el("div", { class: "links" }, el("a", { href: "/api/admin/studio/" + encodeURIComponent(t.id) + "/preview", target: "_blank", rel: "noopener" }, "Tasarımı aç")) : null)))
        : el("p", { class: "hint" }, "Henüz ücretsiz deneme yok."));
  }

  async function loadList() {
    try {
      const { orders, stats, trials: latest, accounts: people } = await api("/api/admin/studio");
      if (stats) showStats(stats);
      trials = (latest || []).map((t) => ({ ...t, locked: stats && t.prompts >= (t.invited ? stats.inviteFree : stats.free) }));
      accounts = people || [];
      if (!current) view === "accounts" ? showAccounts() : showTrials();
      emptyEl.hidden = orders.length > 0;
      listEl.replaceChildren(...orders.map((o) => el("li", {}, el("button", { type: "button", "aria-current": String(o.id === current), onclick: () => open(o.id) },
        el("div", { class: "row" }, el("span", { class: "who" }, (o.handoff && (o.handoff.company || o.handoff.name)) || o.email || o.id), el("span", {}, when(o.paidAt || o.updatedAt))),
        el("div", { class: "row" }, el("span", { class: "snip" }, (PLAN[o.plan] || o.plan) + " · " + euro(o.amount) + (o.social ? " · Sosyal medya" : "")), el("span", { class: "badge " + o.status }, STATUS[o.status] || o.status))))));
    } catch (e) { /* next round */ }
  }

  function open(id) {
    current = id;
    history.replaceState(null, "", "/admin/destek/studio?p=" + encodeURIComponent(id));
    loadList(); loadOrder();
  }

  async function loadOrder() {
    if (!current) return;
    let o;
    try { o = await api("/api/admin/studio/" + encodeURIComponent(current)); } catch (e) { return; }
    const h = o.handoff || {};
    const versions = (o.state && o.state.versions) || [];
    const latest = versions.length ? versions[Math.min(o.state.current || 0, versions.length - 1)].html : "";
    // What the customer handed over; the studio may hold newer edits made after that.
    const approved = o.approved || null;
    const html = approved ? approved.html : latest;
    const preview = "/api/admin/studio/" + encodeURIComponent(o.id) + "/preview";
    const status = el("select", { "aria-label": "Durum" }, ...Object.entries(STATUS).map(([value, label]) => {
      const option = el("option", { value }, label); if (value === o.status) option.selected = true; return option;
    }));
    const saved = el("span", { class: "status" }, "");
    status.addEventListener("change", async () => {
      try { await api("/api/admin/studio/" + encodeURIComponent(o.id), { method: "POST", body: JSON.stringify({ action: "status", status: status.value }) }); saved.textContent = "Kaydedildi."; loadList(); }
      catch (e) { saved.textContent = "Kaydedilemedi."; }
    });
    const download = el("button", { type: "button", class: "ghost", onclick: () => {
      const blob = new Blob(["<!doctype html>\\n<html lang=\\"de\\">\\n<head>\\n<meta charset=\\"utf-8\\">\\n<meta name=\\"viewport\\" content=\\"width=device-width, initial-scale=1\\">\\n<script src=\\"https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4\\"></scr" + "ipt>\\n</head>\\n<body>\\n" + html + "\\n</body>\\n</html>\\n"], { type: "text/html" });
      const a = el("a", { href: URL.createObjectURL(blob), download: "website-" + o.id + ".html" }); document.body.append(a); a.click(); a.remove();
    } }, "HTML indir");
    const facts = (pairs) => el("dl", { class: "facts" }, ...pairs.flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, v || "-")]));
    // The site as the customer panel shows it: address, online since, hosting paid until.
    const site = o.site || {};
    const day = (ms) => ms ? new Date(ms).toISOString().slice(0, 10) : "";
    const siteUrl = el("input", { type: "url", placeholder: "https://www.musterfirma.de", value: site.url || "" });
    const sitePublished = el("input", { type: "date", value: day(site.publishedAt) });
    const siteUntil = el("input", { type: "date", value: day(site.hostingUntil) });
    const siteSaved = el("span", { class: "status" }, "");
    sitePublished.addEventListener("change", () => {
      if (sitePublished.value && !siteUntil.value) { const d = new Date(sitePublished.value); d.setUTCFullYear(d.getUTCFullYear() + 1); siteUntil.value = d.toISOString().slice(0, 10); }
    });
    const saveSite = async () => {
      try {
        await api("/api/admin/studio/" + encodeURIComponent(o.id), { method: "POST", body: JSON.stringify({ action: "site", url: siteUrl.value.trim(), publishedAt: sitePublished.value, hostingUntil: siteUntil.value }) });
        siteSaved.textContent = "Kaydedildi. Müşteri panelinde görünür."; loadList(); loadOrder();
      } catch (e) { siteSaved.textContent = "Kaydedilemedi: adres https:// ile başlamalı."; }
    };
    orderEl.replaceChildren(
      el("div", { class: "thread-head" },
        el("div", {}, el("h2", {}, (h.company || h.name || o.email || o.id)), el("div", { class: "meta" }, (PLAN[o.plan] || o.plan) + " · " + euro(o.amount) + " · ödendi " + when(o.paidAt))),
        el("div", { class: "actions" }, status, saved)),
      el("div", { class: "details" },
        el("div", { class: "box" }, el("h3", {}, "Sipariş"), facts([
          ["Paket", PLAN[o.plan] || o.plan], ["Sosyal medya", o.social ? "Social Media Start (" + (o.socialStatus === "cancelled" ? "iptal edildi" : o.socialStatus === "ending" ? "iptal edildi, ay sonunda biter" : "aktif") + ")" : "yok"],
          ["Ödeyen e-posta", o.email], ["Proje", o.id], ["Stripe", (o.checkout && o.checkout.id) || "-"]])),
        el("div", { class: "box" }, el("h3", {}, "Yayındaki site (müşteri panelinde görünür)"),
          el("div", { class: "site-form" },
            el("label", {}, "Adres"), siteUrl, el("label", {}, "Yayın tarihi"), sitePublished, el("label", {}, "Barındırma bitişi"), siteUntil,
            el("div", { class: "links" }, el("button", { type: "button", onclick: saveSite }, "Kaydet"), siteSaved)),
          el("p", { class: "hint" }, "Yayın tarihi girilince durum „Yayında“ olur ve bitiş tarihi bir yıl sonrası olarak önerilir. Yenileme (49,90 €) ödenince bitişi bir yıl ileri al.")),
        el("div", { class: "box" }, el("h3", {}, "Müşterinin bilgileri"), h.at ? facts([
          ["Ad", h.name], ["E-posta", h.email], ["Telefon", h.phone], ["Firma", h.company], ["Domain", h.domain],
          ["Kanallar", (h.channels || []).join(", ")], ["Mesaj", h.message], ["Gönderildi", when(h.at)]]) : el("p", { class: "hint" }, "Müşteri henüz bilgilerini göndermedi.")),
        el("div", { class: "box" }, el("h3", {}, "Tasarım"), approved
          ? el("div", {},
              el("p", { class: "hint" }, "Müşterinin onaylayıp gönderdiği sürüm (" + when(approved.at) + "). Yayına bu sürüm alınır." + (latest && latest !== approved.html ? " Müşteri sonrasında stüdyoda değişiklik yapmış." : "")),
              el("div", { class: "links" }, el("a", { href: preview, target: "_blank", rel: "noopener" }, "Onaylanan sürümü aç"), download,
                latest && latest !== approved.html ? el("a", { href: preview + "?surum=son", target: "_blank", rel: "noopener" }, "Son taslağı aç") : null))
          : versions.length
          ? el("div", { class: "links" }, el("a", { href: preview, target: "_blank", rel: "noopener" }, "Tasarımı aç (" + versions.length + " versiyon)"), download)
          : el("p", { class: "hint" }, "Kayıtlı tasarım yok.")),
        el("div", { class: "box" }, el("h3", {}, "Müşterinin stüdyodaki istekleri"),
          el("ol", { class: "chat" }, ...((o.state && o.state.chat) || []).filter((m) => m.role === "user").map((m) => el("li", {}, m.text))))));
  }

  loadList(); loadOrder();
  setInterval(() => { if (!document.hidden) loadList(); }, 30000);
})();
`;

/** The site the admin entered: an http(s) address (or none) and two dates (YYYY-MM-DD, or empty); null if invalid. */
export function cleanSite(body) {
  const url = typeof body?.url === "string" ? body.url.trim().slice(0, 300) : "";
  if (url) {
    try {
      if (!/^https?:$/.test(new URL(url).protocol)) return null;
    } catch {
      return null;
    }
  }
  const date = (value) => {
    if (!value) return null;
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
    const ms = Date.parse(`${value}T12:00:00Z`);
    return Number.isFinite(ms) ? ms : undefined;
  };
  const publishedAt = date(body?.publishedAt);
  const hostingUntil = date(body?.hostingUntil);
  if (publishedAt === undefined || hostingUntil === undefined) return null;
  return { url, publishedAt, hostingUntil };
}

const allowedOrigin = (request) => SITE_ORIGINS.includes(request.headers.get("Origin"));

/** Answers /admin/destek/studio* and /api/admin/studio*, or null for any other path. */
export async function handleStudioAdmin(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  if (path === "/admin/destek/studio.js") return new Response(SCRIPT, { headers: { "Content-Type": "text/javascript; charset=utf-8", ...HEADERS } });
  if (path === "/admin/destek/studio.css") return new Response(CSS, { headers: { "Content-Type": "text/css; charset=utf-8", ...HEADERS } });
  if (path === "/admin/destek/studio") {
    if (!env.SUPPORT) return new Response("Kapalı", { status: 503, headers: HEADERS });
    return (await signedIn(request, env))
      ? new Response(PAGE, { headers: { "Content-Type": "text/html; charset=utf-8", ...HEADERS } })
      : new Response(null, { status: 303, headers: { ...NO_STORE, Location: "/admin/destek" } });
  }
  const match = path.match(/^\/api\/admin\/studio(?:\/([^/]+)(\/preview)?)?$/);
  if (!match) return null;
  if (!env.SUPPORT || !(await signedIn(request, env))) return json({ error: "signed_out" }, 401);
  const [, id, preview] = match;
  if (id === "invites" && !preview) {
    if (request.method !== "POST" || !allowedOrigin(request)) return json({ error: "method" }, 405);
    const body = await readBody(request, 2000);
    if (!body || (body.website != null && typeof body.website !== "string")) return json({ error: "website" }, 400);
    const website = (body.website || "").trim();
    if (website && !checkSiteUrl(website)) return json({ error: "website" }, 400);
    const code = newToken();
    await desk(env).createStudioInvite({ hash: await sha256Hex(code), expiresAt: Date.now() + 30 * DAY });
    const link = new URL("/website-studio", SITE_URL);
    if (website) link.searchParams.set("website", website);
    link.hash = `einladung=${code}`;
    return json({ link: link.href }, 201);
  }
  if (!id) {
    if (request.method !== "GET") return json({ error: "method" }, 405);
    const studio = desk(env);
    const [orders, stats, trials, accounts] = await Promise.all([
      studio.studioOrders(), studio.studioStats({ free: FREE_PROMPTS }), studio.studioTrials(50), studio.studioAccounts(50),
    ]);
    return json({ orders, stats: { ...stats, free: FREE_PROMPTS, inviteFree: INVITE_PROMPTS }, trials, accounts });
  }
  if (!ORDER_ID.test(id)) return json({ error: "not_found" }, 404);
  const order = await desk(env).studioOrder(id);
  if (!order) return json({ error: "not_found" }, 404);
  if (preview) {
    // The handed-over version unless the latest draft is asked for (?surum=son).
    const html = (url.searchParams.get("surum") !== "son" && order.approved?.html) || currentVersion(order.state)?.html
      || "<p style=\"padding:2rem;font-family:sans-serif\">Kayıtlı tasarım yok.</p>";
    return new Response(frameHtml(html), {
      headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": FRAME_CSP, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", ...NO_STORE },
    });
  }
  if (request.method === "GET") return json(order);
  if (request.method !== "POST" || !allowedOrigin(request)) return json({ error: "method" }, 405);
  let body = null;
  try {
    body = JSON.parse((await request.text()).slice(0, 2000));
  } catch { /* invalid */ }
  if (body?.action === "site") {
    const site = cleanSite(body);
    if (!site) return json({ error: "site" }, 400);
    await desk(env).setStudioSite(id, site);
    if (site.publishedAt && order.status !== "published" && order.status !== "refunded") await desk(env).setStudioOrderStatus(id, "published");
    return json({ ok: true });
  }
  if (body?.action !== "status" || !ORDER_STATUSES.includes(body.status)) return json({ error: "action" }, 400);
  await desk(env).setStudioOrderStatus(id, body.status);
  return json({ ok: true });
}
