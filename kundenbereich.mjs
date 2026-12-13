// Kundenbereich (/kundenbereich): the signed-in customer's orders from /api/website-studio/panel
// (workers/contact-form/src/studio-account.js): status, the published site and its hosting, the version handed over,
// and the ways on: edit in the studio, hand over the changes, Stripe's customer portal for invoices and the subscription.
// Signing in happens in the studio (/website-studio?anmelden=kundenbereich), which sends the visitor back here.
const API = "/api/website-studio";
const $ = (selector) => document.querySelector(selector);

const STATUS = {
  paid: { label: "Bezahlt", tone: "wait" },
  submitted: { label: "Angaben eingegangen", tone: "work" },
  in_progress: { label: "In Arbeit", tone: "work" },
  published: { label: "Online", tone: "live" },
  refunded: { label: "Erstattet", tone: "off" },
};

const euro = (cents) => `${(cents / 100).toFixed(2).replace(".", ",")} €`;
const date = (ms) => (ms ? new Date(ms).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" }) : "");

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children) if (child !== null && child !== undefined && child !== false) node.append(child);
  return node;
}

async function api(path, { method = "GET", body } = {}) {
  const response = await fetch(`${API}${path}`, {
    method,
    credentials: "same-origin",
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, data };
}

function message(text) {
  const box = $("#panel-msg");
  box.hidden = !text;
  box.textContent = text;
}

/** What happens now, in one sentence, by status and package. */
function nextStep(order) {
  if (order.status === "refunded") return "Diese Bestellung wurde erstattet.";
  if (order.status === "published") {
    return order.changed
      ? "Ihre Website ist online. Im Studio haben Sie seitdem Änderungen gemacht; klicken Sie auf „Änderungen veröffentlichen lassen“, wenn sie online gehen sollen."
      : "Ihre Website ist online. Änderungen machen Sie im Studio und lassen sie dann veröffentlichen.";
  }
  if (order.status === "submitted" || order.status === "in_progress") {
    return order.site?.url
      ? "Wir veröffentlichen Ihre Änderungen und melden uns innerhalb von zwei Werktagen."
      : order.plan === "service"
        ? "Ihre Angaben sind bei uns. Wir gestalten Ihre Website fertig und melden uns innerhalb von zwei Werktagen."
        : "Ihre Angaben sind bei uns. Wir veröffentlichen Ihre Website und melden uns innerhalb von zwei Werktagen.";
  }
  return order.plan === "service"
    ? "Schicken Sie uns Ihre Angaben (Texte, Bilder, Impressum), dann gestalten wir Ihre Website fertig."
    : "Gestalten Sie Ihre Website im Studio fertig und klicken Sie dann auf „Veröffentlichen lassen“.";
}

/** Opens the order's project in this browser, then the studio (optionally with the hand-over form). */
async function openInStudio(order, button, publish) {
  button.disabled = true;
  message("");
  const { ok } = await api("/account/open", { method: "POST", body: { id: order.id } }).catch(() => ({ ok: false }));
  if (ok) {
    try { sessionStorage.removeItem("nd-website-studio-v2"); } catch { /* blocked */ }
    location.assign(publish ? "/website-studio?veroeffentlichen=1" : "/website-studio");
    return;
  }
  message("Das Projekt konnte nicht geöffnet werden. Bitte laden Sie die Seite neu.");
  button.disabled = false;
}

async function openBilling(order, button) {
  button.disabled = true;
  message("");
  const { ok, data } = await api("/panel/billing", { method: "POST", body: { id: order.id } }).catch(() => ({ ok: false, data: {} }));
  if (ok && /^https:\/\/billing\.stripe\.com\//.test(data.url || "")) {
    location.assign(data.url);
    return;
  }
  message(data.error === "no_customer"
    ? "Zu dieser Bestellung finden wir bei Stripe noch keine Rechnungen. Schreiben Sie uns, wir schicken Sie Ihnen."
    : "Die Rechnungsübersicht ließ sich gerade nicht öffnen. Bitte versuchen Sie es später noch einmal oder schreiben Sie an info@narli-digital.de.");
  button.disabled = false;
}

function card(order, renewalCents) {
  const status = STATUS[order.status] || { label: order.status, tone: "wait" };
  const facts = [
    ["Paket", `${order.planName} · ${euro(order.amount)} · bestellt am ${date(order.paidAt)}`],
  ];
  if (order.site?.url) {
    const link = el("a", { href: order.site.url, target: "_blank", rel: "noopener" }, order.site.url.replace(/^https?:\/\//, "").replace(/\/$/, ""));
    facts.push(["Website", link]);
  }
  if (order.site?.publishedAt) facts.push(["Online seit", date(order.site.publishedAt)]);
  if (order.site?.hostingUntil) {
    const soon = order.site.hostingUntil - Date.now() < 45 * 86_400_000;
    facts.push(["Hosting bis", `${date(order.site.hostingUntil)}${soon ? ` · Verlängerung um 12 Monate: ${euro(renewalCents)}; wir melden uns bei Ihnen` : ""}`]);
  }
  if (order.social) {
    const social = order.socialStatus === "cancelled" ? "beendet" : order.socialStatus === "ending" ? "gekündigt, endet zum Ende des bezahlten Monats" : "aktiv, monatlich kündbar";
    facts.push(["Social Media Start", social]);
  }
  if (order.approved) facts.push(["Freigegebene Version", `${order.approved.label || "Entwurf"} vom ${date(order.approved.at)}${order.changed ? " · seitdem geändert" : ""}`]);

  const actions = [];
  if (order.status !== "refunded") {
    const edit = el("button", { type: "button", class: "legal-button panel-secondary" }, "Im Studio bearbeiten");
    edit.addEventListener("click", () => openInStudio(order, edit, false));
    actions.push(edit);
    const handedOver = Boolean(order.handoffAt);
    const waiting = (order.status === "submitted" || order.status === "in_progress") && !order.changed;
    if (!waiting) {
      const label = !handedOver ? (order.plan === "service" ? "Angaben senden" : "Veröffentlichen lassen") : "Änderungen veröffentlichen lassen";
      const publish = el("button", { type: "button", class: "legal-button" }, label);
      publish.addEventListener("click", () => openInStudio(order, publish, true));
      actions.push(publish);
    }
  }
  if (order.billing) {
    const billing = el("button", { type: "button", class: "panel-link" }, "Rechnungen und Abo");
    billing.addEventListener("click", () => openBilling(order, billing));
    actions.push(billing);
  }

  return el("article", { class: "panel-card" },
    el("div", { class: "panel-card-head" },
      el("h2", {}, order.title || "Ihre Website"),
      el("span", { class: `panel-status is-${status.tone}` }, status.label)),
    el("p", { class: "panel-next" }, nextStep(order)),
    el("dl", { class: "panel-facts" }, ...facts.flatMap(([term, value]) => [el("dt", {}, term), el("dd", {}, value)])),
    actions.length ? el("div", { class: "panel-actions" }, ...actions) : null);
}

async function load() {
  let result;
  try {
    result = await api("/panel");
  } catch {
    result = { ok: false, data: {} };
  }
  $("#panel-loading").hidden = true;
  if (!result.ok) {
    $("#panel-main").hidden = false;
    message("Der Kundenbereich ist gerade nicht erreichbar. Bitte laden Sie die Seite in einer Minute neu.");
    return;
  }
  const { account, orders = [], drafts = 0, renewalCents = 4990 } = result.data;
  if (!account) {
    $("#panel-signin").hidden = false;
    return;
  }
  $("#panel-main").hidden = false;
  $("#panel-email").textContent = `Angemeldet als ${account.email}`;
  $("#panel-orders").replaceChildren(...orders.map((order) => card(order, renewalCents)));
  $("#panel-empty").hidden = orders.length > 0;
  const draftsNote = $("#panel-drafts");
  draftsNote.hidden = drafts === 0;
  draftsNote.replaceChildren(
    `${drafts === 1 ? "Ein weiterer Entwurf" : `${drafts} weitere Entwürfe`} ohne Bestellung liegt im `,
    el("a", { href: "/website-studio" }, "Website-Studio"),
    " unter „Meine Projekte“.");
}

$("#panel-logout").addEventListener("click", async () => {
  await api("/logout", { method: "POST", body: {} }).catch(() => {});
  try { sessionStorage.removeItem("nd-website-studio-v2"); } catch { /* blocked */ }
  location.reload();
});

load();
