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
<title>Website-Studio yönetimi · NARLI DIGITAL</title>
<link rel="stylesheet" href="/admin/destek/app.css?v=2">
<link rel="stylesheet" href="/admin/destek/studio.css?v=6">
<script src="/admin/destek/studio.js?v=8" defer></script>
</head>
<body class="studio-admin">
<header class="top studio-top">
<p class="brand"><strong>NARLI</strong> <span>DIGITAL</span></p>
<nav class="top-links"><a href="/admin/destek">Sohbet kutusu</a></nav>
</header>
<main class="studio-dashboard">
  <div class="studio-heading">
    <h1>Website-Studio yönetimi</h1>
    <div class="studio-tools">
      <a class="studio-link" href="https://dash.cloudflare.com/?to=/:account/web-analytics" target="_blank" rel="noopener">Ziyaret raporu</a>
      <button type="button" class="ghost" id="refresh">Yenile</button>
      <button type="button" id="new-invite">Davet oluştur</button>
    </div>
  </div>
  <p class="dashboard-status" id="dashboard-status" role="status">Yükleniyor…</p>
  <section id="stats" aria-label="Stüdyo özeti"></section>

  <nav class="studio-nav" aria-label="Yönetim bölümleri">
    <button type="button" data-view="orders" aria-pressed="true" aria-controls="view-orders">Siparişler</button>
    <button type="button" data-view="trials" aria-pressed="false" aria-controls="view-trials">Denemeler</button>
    <button type="button" data-view="accounts" aria-pressed="false" aria-controls="view-accounts">Hesaplar</button>
    <button type="button" data-view="invites" aria-pressed="false" aria-controls="view-invites">Davetler</button>
  </nav>

  <div id="view-orders" class="studio-columns">
    <section class="studio-panel" aria-label="Sipariş listesi">
      <div class="panel-top">
        <div class="row"><h2>Siparişler</h2><span class="meta" id="order-count"></span></div>
        <div class="studio-filters">
          <label for="order-search">Sipariş ara<input id="order-search" type="search" placeholder="Firma, e-posta veya proje numarası"></label>
          <label for="order-filter">Durum<select id="order-filter">
            <option value="all">Tüm durumlar</option>
            <option value="open">Açık siparişler</option>
            <option value="paid">Bilgi bekleniyor</option>
            <option value="submitted">Bilgiler geldi</option>
            <option value="in_progress">Çalışılıyor</option>
            <option value="published">Yayında</option>
            <option value="refunded">İade edildi</option>
          </select></label>
        </div>
      </div>
      <p class="studio-empty" id="list-empty" hidden></p>
      <ul class="studio-orders" id="orders"></ul>
    </section>
    <section class="studio-panel" id="order" aria-label="Sipariş ayrıntıları">
      <p class="studio-empty">Ayrıntıları görmek için bir sipariş seçin.</p>
    </section>
  </div>

  <section class="studio-panel" id="view-trials" aria-labelledby="trials-title" hidden>
    <div class="panel-top panel-toolbar">
      <div><h2 id="trials-title">Ücretsiz denemeler</h2><p class="meta" id="trial-count"></p></div>
      <label for="trial-filter">Göster<select id="trial-filter">
        <option value="all">Tüm denemeler</option>
        <option value="draft">Taslak oluşturanlar</option>
        <option value="invited">Davetle başlayanlar</option>
        <option value="empty">Taslağı oluşmamış projeler</option>
      </select></label>
    </div>
    <ul class="studio-records" id="trial-rows"></ul>
    <p class="studio-empty" id="trial-empty" hidden></p>
  </section>

  <section class="studio-panel" id="view-accounts" aria-labelledby="accounts-title" hidden>
    <div class="panel-top">
      <h2 id="accounts-title">Kayıtlı hesaplar</h2>
      <div id="account-stats"></div>
    </div>
    <ul class="studio-records" id="account-rows"></ul>
    <p class="studio-empty" id="account-empty" hidden>Henüz kayıtlı hesap yok.</p>
  </section>

  <section id="view-invites" class="studio-columns" aria-label="Davetler" hidden>
    <form class="studio-panel invite-form" id="invite-form">
      <h2>${INVITE_PROMPTS} adımlık davet</h2>
      <p class="meta">Bağlantı 30 gün geçerlidir ve bir proje için etkinleştirilebilir.</p>
      <label for="invite-website">Müşterinin web adresi (isteğe bağlı)</label>
      <input id="invite-website" name="website" type="text" inputmode="url" maxlength="300" placeholder="www.ornek.de">
      <div class="links"><button type="submit">Davet bağlantısı oluştur</button></div>
      <div class="invite-result" id="invite-result" hidden>
        <label for="invite-link">Davet bağlantısı</label>
        <input id="invite-link" type="text" readonly>
        <button type="button" class="ghost" id="invite-copy">Bağlantıyı kopyala</button>
      </div>
      <p class="meta" id="invite-status" role="status"></p>
    </form>
    <div class="studio-panel panel-top">
      <h2>Davet kullanımı</h2>
      <div id="invite-stats"></div>
      <p class="meta">Sayaç, davet etkinleştirildiğinde açılan projeleri gösterir.</p>
    </div>
  </section>
</main>
</body>
</html>`;

const CSS = `
.studio-admin{--studio-border:#dce7ea;--studio-muted:#506777;--studio-accent:#087b6d;background:#f2f7f8;color:#142b36}
.studio-admin [hidden]{display:none!important}
.studio-top{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.top-links a{font-weight:650;text-decoration:none}
.studio-dashboard{width:min(calc(100% - 48px),1280px);margin:0 auto;padding:32px 0 56px}
.studio-heading,.studio-tools,.studio-panel .row,.panel-toolbar,.studio-order-head,.links{
  display:flex;align-items:center;gap:10px 16px;flex-wrap:wrap
}
.studio-heading,.studio-panel .row,.panel-toolbar,.studio-order-head{justify-content:space-between}
.studio-heading h1{margin:0;font-size:clamp(24px,4vw,36px);letter-spacing:-.03em}
.studio-link{color:var(--studio-accent);font-weight:650;text-underline-offset:3px}
.studio-tools button,.studio-nav button,.studio-panel button{min-height:38px}
.dashboard-status,.studio-admin .meta{color:var(--studio-muted);font-size:13px}
.dashboard-status{min-height:20px;margin:10px 0 16px}
.studio-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:0}
.studio-metrics>div{min-width:0;padding:16px;background:#fff;border:1px solid var(--studio-border);border-radius:14px}
.studio-metrics dt{font-size:13px;font-weight:650;color:var(--studio-muted)}
.studio-metrics dd{margin:3px 0;font-size:28px;font-weight:750;line-height:1.15}
.studio-metrics .metric-period{margin:0;color:var(--studio-muted);font-size:12px;font-weight:400}
.studio-metrics.compact dd{font-size:21px}
.studio-totals{margin:10px 0 20px}
.studio-totals summary{padding:8px 0;font-size:13px;color:var(--studio-accent);cursor:pointer}
.studio-totals p{margin:10px 0 0}
.studio-nav{display:flex;gap:6px;flex-wrap:wrap;margin:22px 0 14px;border-bottom:1px solid var(--studio-border)}
.studio-nav button{padding:8px 13px;border:0;border-bottom:2px solid transparent;border-radius:8px 8px 0 0;background:transparent;color:var(--studio-muted);font-weight:650}
.studio-nav button:hover,.studio-nav button[aria-pressed="true"]{background:#e2f1ee;color:#07584f}
.studio-nav button[aria-pressed="true"]{border-bottom-color:var(--studio-accent)}
.studio-columns{display:grid;grid-template-columns:minmax(260px,.8fr) minmax(0,1.35fr);gap:16px;align-items:start}
.studio-panel{min-width:0;background:#fff;border:1px solid var(--studio-border);border-radius:15px;overflow:hidden}
.panel-top,.studio-order-head{padding:16px 18px}
.studio-order-head{border-bottom:1px solid var(--studio-border);align-items:flex-start}
.studio-order-head .meta{margin-top:5px}
.studio-panel h2{margin:0;font-size:17px;overflow-wrap:anywhere}
.studio-panel .panel-top>p,.panel-toolbar p{margin:5px 0 0}
.studio-panel .studio-empty{margin:0;padding:18px;color:var(--studio-muted)}
.studio-filters,.site-form{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px;margin-top:12px}
.studio-filters{grid-template-columns:minmax(0,1fr) minmax(104px,.62fr)}
.studio-panel label{display:grid;gap:5px;min-width:0;color:var(--studio-muted);font-size:13px;font-weight:650}
.studio-panel input,.studio-panel select{box-sizing:border-box;width:100%;min-width:0;min-height:38px;padding:7px 9px;border:1px solid #cbdadf;border-radius:8px;background:#fff;color:#142b36;font:inherit;font-weight:400}
.studio-orders,.studio-records{list-style:none;margin:0;padding:0}
.studio-orders li,.studio-records li{border-top:1px solid var(--studio-border)}
.studio-orders button{display:grid;gap:6px;width:100%;padding:12px 16px;border:0;border-left:3px solid transparent;border-radius:0;background:#fff;color:inherit;text-align:left}
.studio-orders button:hover,.studio-orders button[aria-current="true"]{background:#edf7f5}
.studio-orders button[aria-current="true"]{border-left-color:var(--studio-accent)}
.studio-orders strong,.studio-records .brief{overflow-wrap:anywhere}
.studio-records li{display:grid;gap:5px;padding:12px 18px}
.studio-records .brief{margin:0;font-size:14px;white-space:pre-wrap}
.record-tags{display:flex;gap:5px;flex-wrap:wrap}
.badge.paid,.badge.locked{background:#fff0d6;color:#745000}
.badge.submitted,.badge.in_progress{background:#e7effc;color:#23408e}
.badge.published,.badge.invited{background:#e0f3ee;color:#086253}
.badge.refunded{background:#eef3f5;color:#506777}
.details{padding:14px;display:grid;gap:12px}
.box{border:1px solid var(--studio-border);border-radius:12px;padding:13px}
.box h3{margin:0 0 8px;font-size:15px}
.facts{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:6px 13px;margin:0}
.facts dt{color:var(--studio-muted)}
.facts dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}
.chat{margin:0;padding-left:18px;font-size:14px;overflow-wrap:anywhere}
.links{font-size:14px}
.site-form .site-address,.site-form .links{grid-column:1/-1}
.studio-order-head .status,.site-form .status{font-size:13px;color:var(--studio-muted)}
.invite-form{display:grid;gap:11px;padding:18px}
.invite-form p{margin:0}
.invite-result{display:grid;gap:7px;justify-items:start}
.invite-result input{width:100%}
#account-stats{margin-top:10px}
.studio-admin :is(a,button,input,select,summary):focus-visible{outline:2px solid #087b6d;outline-offset:3px}
@media(max-width:850px){
  .studio-columns{grid-template-columns:1fr}
  .studio-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}
}
@media(max-width:520px){
  .studio-dashboard{width:calc(100% - 24px);padding-top:20px}
  .studio-heading{align-items:flex-start}
  .studio-metrics{gap:8px}
  .studio-metrics>div{padding:10px}
  .studio-nav{gap:0}
  .studio-nav button{padding-inline:9px}
  .site-form,.studio-filters{grid-template-columns:1fr}
  .facts{grid-template-columns:1fr;gap:3px}
  .facts dd{margin-bottom:6px}
}
`;

const SCRIPT = `
"use strict";
(() => {
  const STATUS = { paid: "Ödendi, bilgi bekleniyor", submitted: "Bilgiler geldi", in_progress: "Çalışılıyor", published: "Yayında", refunded: "İade edildi" };
  const PLAN = { diy: "Kendisi tasarlıyor", service: "Biz tasarlıyoruz" };
  const listEl = document.getElementById("orders");
  const emptyEl = document.getElementById("list-empty");
  const orderEl = document.getElementById("order");
  const views = {
    orders: document.getElementById("view-orders"),
    trials: document.getElementById("view-trials"),
    accounts: document.getElementById("view-accounts"),
    invites: document.getElementById("view-invites"),
  };
  const tabs = [...document.querySelectorAll("[data-view]")];
  const params = new URLSearchParams(location.search);
  const requestedView = params.get("view");
  let view = Object.hasOwn(views, requestedView) ? requestedView : "orders";
  let current = params.get("p");
  let orders = [];
  let trials = [];
  let accounts = [];
  let stats;
  let listRequest = 0;
  let orderRequest = 0;
  const el = (tag, attrs = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === "class") node.className = v;
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? "" : v);
    }
    for (const child of children) if (child != null) node.append(child);
    return node;
  };
  const when = (ms) => ms ? new Date(ms).toLocaleString("tr-TR", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Berlin" }) : "-";
  const euro = (cents) => (cents / 100).toFixed(2).replace(".", ",") + " €";
  const api = async (path, options = {}) => {
    const res = await fetch(path, { credentials: "same-origin", headers: { "Content-Type": "application/json" }, ...options });
    if (res.status === 401) { location.href = "/admin/destek"; throw new Error("session"); }
    if (!res.ok) throw new Error("http " + res.status);
    return res.json();
  };

  const statsEl = document.getElementById("stats");
  const refresh = document.getElementById("refresh");
  const dashboardStatus = document.getElementById("dashboard-status");
  const orderSearch = document.getElementById("order-search");
  const orderFilter = document.getElementById("order-filter");
  const trialFilter = document.getElementById("trial-filter");
  const inviteForm = document.getElementById("invite-form");
  const inviteLink = document.getElementById("invite-link");
  const inviteResult = document.getElementById("invite-result");
  const inviteStatus = document.getElementById("invite-status");
  tabs.forEach((tab) => tab.addEventListener("click", () => selectView(tab.dataset.view)));
  document.getElementById("new-invite").addEventListener("click", () => {
    selectView("invites");
    inviteForm.elements.website.focus();
  });
  refresh.addEventListener("click", () => loadList());
  orderSearch.addEventListener("input", () => showOrders());
  orderFilter.addEventListener("change", () => showOrders());
  trialFilter.addEventListener("change", () => showTrials());

  inviteForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = inviteForm.querySelector('button[type="submit"]');
    button.disabled = true;
    inviteResult.hidden = true;
    inviteLink.value = "";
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
  function updateAddress() {
    const query = new URLSearchParams();
    if (view === "orders" && current) query.set("p", current);
    if (view !== "orders") query.set("view", view);
    const search = query.toString();
    history.replaceState(null, "", "/admin/destek/studio" + (search ? "?" + search : ""));
  }

  function selectView(next) {
    view = next;
    for (const [name, panel] of Object.entries(views)) panel.hidden = name !== view;
    tabs.forEach((tab) => tab.setAttribute("aria-pressed", String(tab.dataset.view === view)));
    updateAddress();
    showView();
  }

  function metrics(rows, compact = false) {
    return el("dl", { class: "studio-metrics" + (compact ? " compact" : "") },
      ...rows.map(([label, value, range]) => el("div", {},
        el("dt", {}, label),
        el("dd", {}, String(value ?? 0)),
        range ? el("dd", { class: "metric-period" }, range) : null)));
  }

  function showStats() {
    const open = statsEl.querySelector("details")?.open;
    statsEl.replaceChildren(
      metrics([
        ["Başlayan proje", stats.day, "Son 24 saat"],
        ["Taslak oluşturan", stats.dayDrafts, "Son 24 saatte başlayan projeler"],
        ["Davetle başlayan", stats.dayInvited, "Son 24 saat"],
        ["Açık sipariş", stats.openOrders, "Bilgi veya yayın bekleyenler"],
      ]),
      el("details", { class: "studio-totals", open },
        el("summary", {}, "Diğer sayaçlar"),
        metrics([
          ["Başlayan proje · 7 gün", stats.week], ["Başlayan proje · 30 gün", stats.month],
          ["Toplam proje kaydı", stats.projects], ["KI adımı", stats.prompts],
          ["Hesaba kayıtlı proje", stats.saved], ["Ücretsiz hakkı biten", stats.locked],
          ["Ödenen proje", stats.paid], ["Kayıtlı hesap", stats.accounts],
        ], true),
        el("p", { class: "meta" }, "Bir proje ilk KI adımı, davet etkinleştirmesi veya ödeme adımıyla açılır. Ziyaret sayılarını ziyaret raporundan görebilirsiniz.")));
  }

  const openStatuses = new Set(["paid", "submitted", "in_progress"]);
  const orderName = (order) => order.handoff?.company || order.handoff?.name || order.email || order.id;

  function showOrders() {
    if (!stats) return;
    const filter = orderFilter.value;
    const query = orderSearch.value.trim().toLowerCase();
    const filtered = orders.filter((o) => {
      const matchesStatus = filter === "all" || (filter === "open" ? openStatuses.has(o.status) : filter === o.status);
      return matchesStatus && [orderName(o), o.email, o.handoff?.domain, o.id].join(" ").toLowerCase().includes(query);
    });
    document.getElementById("order-count").textContent = filtered.length === orders.length
      ? orders.length + " sipariş" : filtered.length + " / " + orders.length;
    emptyEl.hidden = filtered.length > 0;
    emptyEl.textContent = orders.length ? "Bu aramaya uyan sipariş yok." : "Henüz sipariş yok.";
    listEl.replaceChildren(...filtered.map((o) => el("li", {},
      el("button", { type: "button", "aria-current": String(o.id === current), onclick: () => { if (o.id !== current) open(o.id); } },
        el("div", { class: "row" },
          el("strong", {}, orderName(o)),
          el("span", { class: "badge " + o.status }, STATUS[o.status] || o.status)),
        el("div", { class: "row meta" },
          el("span", {}, (PLAN[o.plan] || o.plan) + " · " + euro(o.amount) + (o.social ? " · Sosyal medya" : "")),
          el("span", {}, when(o.paidAt || o.updatedAt)))))));
  }

  function showTrials() {
    if (!stats) return;
    const filter = trialFilter.value;
    const filtered = trials.filter((trial) => {
      if (filter === "draft") return trial.versions > 0;
      if (filter === "invited") return trial.invited;
      if (filter === "empty") return !trial.versions;
      return true;
    });
    document.getElementById("trial-count").textContent = filtered.length === trials.length
      ? trials.length + " deneme" : filtered.length + " / " + trials.length + " deneme";
    const empty = document.getElementById("trial-empty");
    empty.hidden = filtered.length > 0;
    empty.textContent = trials.length ? "Bu filtreye uyan deneme yok." : "Henüz ücretsiz deneme yok.";
    document.getElementById("trial-rows").replaceChildren(...filtered.map((t) => el("li", {},
      el("div", { class: "row" },
        el("span", { class: "meta" }, when(t.createdAt) + " · " + t.prompts + " KI adımı"
          + (t.versions ? " · " + t.versions + " sürüm" : "")),
        el("div", { class: "record-tags" },
          t.invited ? el("span", { class: "badge invited" }, "Davetli") : null,
          el("span", { class: "badge " + (t.versions ? "published" : "refunded") }, t.versions ? "Taslak hazır" : "Başlatıldı"),
          t.locked ? el("span", { class: "badge locked" }, "Hakkı bitti") : null)),
      t.brief ? el("p", { class: "brief" }, t.brief) : null,
      t.owner ? el("div", { class: "meta" }, "Kayıtlı e-posta · " + t.owner) : null,
      t.versions ? el("div", { class: "links" },
        el("a", { href: "/api/admin/studio/" + encodeURIComponent(t.id) + "/preview", target: "_blank", rel: "noopener" }, "Tasarımı aç")) : null)));
  }

  function showAccounts() {
    if (!stats) return;
    document.getElementById("account-stats").replaceChildren(metrics([
      ["Toplam hesap", stats.accounts], ["Son 7 gün", stats.accountsWeek],
      ["Google ile", stats.accountsGoogle], ["Şifreli", stats.accountsPassword],
    ], true));
    const how = (a) => [a.google ? "Google" : "", a.password ? "Şifre" : ""].filter(Boolean).join(" + ") || "E-posta bağlantısı";
    document.getElementById("account-empty").hidden = accounts.length > 0;
    document.getElementById("account-rows").replaceChildren(...accounts.map((a) => el("li", {},
      el("div", { class: "row" },
        el("strong", { class: "brief" }, a.email),
        el("span", { class: "badge " + (a.verified ? "published" : "locked") }, a.verified ? "Doğrulandı" : "Doğrulama bekliyor")),
      el("div", { class: "meta" }, when(a.createdAt) + " · " + how(a) + " · " + a.projects + " proje"))));
  }

  function showView() {
    if (!stats) return;
    if (view === "orders") showOrders();
    else if (view === "trials") showTrials();
    else if (view === "accounts") showAccounts();
    else document.getElementById("invite-stats").replaceChildren(metrics([
      ["Son 24 saat", stats.dayInvited], ["Toplam", stats.invited],
    ], true));
  }

  async function loadList() {
    const requestId = ++listRequest;
    refresh.disabled = true;
    try {
      const result = await api("/api/admin/studio");
      if (requestId !== listRequest) return;
      const firstLoad = !stats;
      stats = result.stats;
      orders = result.orders || [];
      trials = (result.trials || []).map((t) => ({ ...t, locked: t.prompts >= (t.invited ? stats.inviteFree : stats.free) }));
      accounts = result.accounts || [];
      showStats();
      showView();
      dashboardStatus.textContent = "Son güncelleme · " + when(Date.now());
      if (firstLoad && view === "orders" && !current && matchMedia("(min-width: 851px)").matches) {
        const firstOrder = orders.find((o) => openStatuses.has(o.status)) || orders[0];
        if (firstOrder) open(firstOrder.id);
      }
    } catch {
      if (requestId === listRequest) dashboardStatus.textContent = "Veriler yüklenemedi. Yenile düğmesiyle tekrar deneyin.";
    } finally {
      if (requestId === listRequest) refresh.disabled = false;
    }
  }

  function open(id) {
    current = id;
    updateAddress();
    showOrders();
    orderEl.replaceChildren(el("p", { class: "studio-empty", role: "status" }, "Sipariş yükleniyor…"));
    loadOrder();
  }

  async function loadOrder(notice = "") {
    const id = current;
    if (!id) return;
    const requestId = ++orderRequest;
    let o;
    try {
      o = await api("/api/admin/studio/" + encodeURIComponent(id));
    } catch {
      if (id === current && requestId === orderRequest) {
        orderEl.replaceChildren(el("div", { class: "panel-top" },
          el("p", { role: "alert" }, "Sipariş yüklenemedi."),
          el("button", { type: "button", class: "ghost", onclick: () => open(id) }, "Tekrar dene")));
      }
      return;
    }
    if (id !== current || requestId !== orderRequest) return;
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
    const saved = el("span", { class: "status", role: "status" }, "");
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
    const siteSaved = el("span", { class: "status", role: "status" }, notice);
    const siteSaveButton = el("button", { type: "submit" }, "Yayın bilgilerini kaydet");
    const siteForm = el("form", { class: "site-form" },
      el("label", { class: "site-address" }, "Web adresi", siteUrl),
      el("label", {}, "Yayın tarihi", sitePublished),
      el("label", {}, "Barındırma bitişi", siteUntil),
      el("div", { class: "links" }, siteSaveButton,
        site.url ? el("a", { href: site.url, target: "_blank", rel: "noopener" }, "Siteyi aç") : null,
        siteSaved));

    status.addEventListener("change", async () => {
      const selected = status.value;
      status.disabled = true;
      siteSaveButton.disabled = true;
      saved.textContent = "Kaydediliyor…";
      try {
        await api("/api/admin/studio/" + encodeURIComponent(o.id), {
          method: "POST", body: JSON.stringify({ action: "status", status: selected }),
        });
        o.status = selected;
        saved.textContent = "Durum kaydedildi.";
        loadList();
      } catch {
        status.value = o.status;
        saved.textContent = "Durum kaydedilemedi.";
      } finally {
        status.disabled = false;
        siteSaveButton.disabled = false;
      }
    });
    sitePublished.addEventListener("change", () => {
      if (sitePublished.value && !siteUntil.value) { const d = new Date(sitePublished.value); d.setUTCFullYear(d.getUTCFullYear() + 1); siteUntil.value = d.toISOString().slice(0, 10); }
    });
    siteForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      siteSaveButton.disabled = true;
      status.disabled = true;
      siteSaved.textContent = "Kaydediliyor…";
      try {
        await api("/api/admin/studio/" + encodeURIComponent(o.id), { method: "POST", body: JSON.stringify({ action: "site", url: siteUrl.value.trim(), publishedAt: sitePublished.value, hostingUntil: siteUntil.value }) });
        loadList();
        if (current === o.id) await loadOrder("Yayın bilgileri kaydedildi.");
      } catch (error) {
        siteSaved.textContent = error.message === "http 400" ? "Web adresini ve tarihleri kontrol edin." : "Kaydedilemedi. Tekrar deneyin.";
      } finally {
        siteSaveButton.disabled = false;
        status.disabled = false;
      }
    });
    const requests = ((o.state && o.state.chat) || []).filter((m) => m.role === "user");

    orderEl.replaceChildren(
      el("div", { class: "studio-order-head" },
        el("div", {}, el("h2", {}, orderName(o)), el("div", { class: "meta" }, (PLAN[o.plan] || o.plan) + " · " + euro(o.amount) + " · " + when(o.paidAt))),
        el("div", {}, el("label", {}, "Sipariş durumu", status), saved)),
      el("div", { class: "details" },
        el("div", { class: "box" },
          el("h3", {}, "Yayın bilgileri"),
          siteForm,
          el("p", { class: "meta" }, "Yayın tarihi girildiğinde sipariş Yayında olur. Barındırma bitişi bir yıl sonrası olarak önerilir. Bu bilgiler müşteri panelinde görünür.")),
        el("div", { class: "box" }, el("h3", {}, "Sipariş"), facts([
          ["Paket", PLAN[o.plan] || o.plan], ["Sosyal medya", o.social ? "Social Media Start (" + (o.socialStatus === "cancelled" ? "iptal edildi" : o.socialStatus === "ending" ? "iptal edildi, ay sonunda biter" : "aktif") + ")" : "yok"],
          ["Ödeyen e-posta", o.email], ["Proje", o.id], ["Stripe", (o.checkout && o.checkout.id) || "-"]])),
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
        requests.length ? el("div", { class: "box" }, el("h3", {}, "Müşterinin stüdyodaki istekleri"),
          el("ol", { class: "chat" }, ...requests.map((m) => el("li", {}, m.text)))) : null));
  }

  selectView(view);
  loadList();
  if (current) loadOrder();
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
