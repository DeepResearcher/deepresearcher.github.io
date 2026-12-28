// Kundenbereich (/kundenbereich): the signed-in customer's orders from /api/website-studio/panel
// (workers/contact-form/src/studio-account.js): status, the published site and its hosting, the version handed over,
// and the ways on: edit in the studio, hand over the changes, Stripe's customer portal for invoices and the subscription.
// Signing in happens in the studio (/website-studio?anmelden=kundenbereich), which sends the visitor back here.
const API = "/api/website-studio";
const SIGN_IN = "/website-studio?anmelden=kundenbereich";
const $ = (selector) => document.querySelector(selector);
let navigationPending = false;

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

function message(text, box = $("#panel-msg")) {
  box.hidden = !text;
  box.textContent = text;
}

/** What happens now, in one sentence, by status and package. */
function nextStep(order) {
  if (order.status === "refunded") return "Diese Bestellung wurde erstattet.";
  if (order.status === "published") {
    return order.changed
      ? "Ihre Website ist online. Sie können die neueste Fassung zur Veröffentlichung einreichen."
      : "Ihre Website ist online. Neue Inhalte können Sie im Studio bearbeiten.";
  }
  if (order.status === "submitted" || order.status === "in_progress") {
    return order.site?.url
      ? "Wir veröffentlichen Ihre Änderungen und melden uns innerhalb von zwei Werktagen."
      : order.plan === "service"
        ? "Ihre Angaben sind bei uns. Wir gestalten Ihre Website fertig und melden uns innerhalb von zwei Werktagen."
        : "Ihre Angaben sind bei uns. Wir veröffentlichen Ihre Website und melden uns innerhalb von zwei Werktagen.";
  }
  return order.plan === "service"
    ? "Senden Sie uns Texte, Bilder und Ihr Impressum. Wir gestalten daraus Ihre Website."
    : "Gestalten Sie Ihre Website im Studio fertig und klicken Sie dann auf „Veröffentlichen lassen“.";
}

function clearLocalDraft() {
  try { sessionStorage.removeItem("nd-website-studio-v2"); } catch { /* blocked */ }
}

async function navigate(button, feedback, destination) {
  if (navigationPending) return;
  navigationPending = true;
  button.disabled = true;
  message("", feedback);
  try {
    location.assign(await destination());
  } catch (error) {
    message(error.message, feedback);
    button.disabled = false;
    navigationPending = false;
  }
}

/** Opens the customer's project in the studio, with the hand-over form when requested. */
function openInStudio(order, button, feedback, publish) {
  return navigate(button, feedback, async () => {
    const result = await api("/account/open", { method: "POST", body: { id: order.id } }).catch(() => null);
    if (result?.status === 401) return SIGN_IN;
    if (!result?.ok) throw new Error("Das Projekt konnte nicht geöffnet werden. Bitte versuchen Sie es erneut.");
    clearLocalDraft();
    return publish ? "/website-studio?veroeffentlichen=1" : "/website-studio";
  });
}

function openBilling(order, button, feedback) {
  return navigate(button, feedback, async () => {
    const result = await api("/panel/billing", { method: "POST", body: { id: order.id } }).catch(() => null);
    if (result?.status === 401) return SIGN_IN;
    if (result?.ok && /^https:\/\/billing\.stripe\.com\//.test(result.data.url || "")) return result.data.url;
    throw new Error(result?.data?.error === "no_customer"
      ? "Zu dieser Bestellung finden wir bei Stripe noch keine Rechnungen. Kontaktieren Sie uns für Ihre Rechnung."
      : "Die Rechnungsübersicht ließ sich gerade nicht öffnen. Bitte versuchen Sie es später noch einmal.");
  });
}

function card(order, renewalCents) {
  const status = STATUS[order.status] || { label: order.status, tone: "wait" };
  const facts = [["Paket", order.planName], ["Gesamtpreis", euro(order.amount)]];
  if (order.paidAt) facts.push(["Bestellt am", date(order.paidAt)]);
  if (order.social) {
    const social = order.socialStatus === "cancelled" ? "beendet" : order.socialStatus === "ending" ? "gekündigt, endet zum Ende des bezahlten Monats" : "aktiv, monatlich kündbar";
    facts.push(["Social Media Start", social]);
  }
  if (order.approved) facts.push(["Freigegebene Version", `${order.approved.label || "Entwurf"} vom ${date(order.approved.at)}${order.changed ? " · seitdem geändert" : ""}`]);

  const website = /^https?:\/\//.test(order.site?.url || "") ? order.site.url : "";
  const siteFacts = [];
  if (order.site?.publishedAt) siteFacts.push(["Online seit", date(order.site.publishedAt)]);
  if (order.site?.hostingUntil) siteFacts.push(["Hosting bis", date(order.site.hostingUntil)]);
  const renewalSoon = order.site?.hostingUntil && order.site.hostingUntil - Date.now() < 45 * 86_400_000;
  const feedback = el("p", { class: "panel-msg", role: "alert", hidden: true });

  const actions = [];
  if (order.status !== "refunded") {
    const handedOver = Boolean(order.handoffAt);
    const waiting = (order.status === "submitted" || order.status === "in_progress") && !order.changed;
    const canPublish = !waiting && (order.status !== "published" || order.changed);
    const publishFirst = canPublish && (order.changed || (!handedOver && order.plan === "service"));
    const edit = el("button", { type: "button", class: publishFirst ? "legal-button panel-secondary" : "legal-button" }, "Im Studio bearbeiten");
    edit.addEventListener("click", () => openInStudio(order, edit, feedback, false));
    actions.push(edit);
    if (canPublish) {
      const label = !handedOver ? (order.plan === "service" ? "Angaben senden" : "Veröffentlichen lassen") : "Änderungen veröffentlichen lassen";
      const publish = el("button", { type: "button", class: publishFirst ? "legal-button" : "legal-button panel-secondary" }, label);
      publish.addEventListener("click", () => openInStudio(order, publish, feedback, true));
      if (publishFirst) actions.unshift(publish);
      else actions.push(publish);
    }
  }
  if (website && order.status !== "refunded") {
    const qr = el("button", { type: "button", class: "panel-link", "aria-haspopup": "dialog" }, "QR-Code erstellen");
    qr.addEventListener("click", async () => {
      message("", feedback);
      try {
        const { openQrCode } = await import("/qr-code.mjs?v=1");
        openQrCode({ address: website, replace: true });
      } catch {
        message("Der QR-Code konnte nicht geladen werden. Bitte versuchen Sie es erneut.", feedback);
      }
    });
    actions.push(qr);
  }
  if (order.billing) {
    const billing = el("button", { type: "button", class: "panel-link" }, "Rechnungen und Abo");
    billing.addEventListener("click", () => openBilling(order, billing, feedback));
    actions.push(billing);
  }

  return el("article", { class: "panel-card" },
    el("div", { class: "panel-card-head" },
      el("div", {}, el("h2", {}, order.title || "Ihre Website"), website
        ? el("a", { class: "panel-website-link", href: website, target: "_blank", rel: "noopener" },
          website.replace(/^https?:\/\//, "").replace(/\/$/, ""))
        : null),
      el("span", { class: `panel-status is-${status.tone}` }, status.label)),
    el("p", { class: "panel-next" }, nextStep(order)),
    siteFacts.length ? el("dl", { class: "panel-site-facts" },
      ...siteFacts.map(([term, value]) => el("div", {}, el("dt", {}, term), el("dd", {}, value)))) : null,
    renewalSoon ? el("p", { class: "panel-renewal" },
      `Die Verlängerung um 12 Monate kostet ${euro(renewalCents)}. Wir melden uns bei Ihnen.`) : null,
    actions.length ? el("div", { class: "panel-actions" }, ...actions) : null,
    feedback,
    el("details", { class: "panel-order-details" },
      el("summary", {}, "Bestelldetails"),
      el("dl", { class: "panel-facts" }, ...facts.flatMap(([term, value]) => [el("dt", {}, term), el("dd", {}, value)]))));
}

async function load() {
  $("#panel-loading").hidden = false;
  $("#panel-error").hidden = true;
  const result = await api("/panel").catch(() => null);
  $("#panel-loading").hidden = true;
  if ((!result?.ok && result?.status !== 401) || (result.ok && !Object.hasOwn(result.data || {}, "account"))) {
    $("#panel-error").hidden = false;
    return;
  }
  const { account, orders = [], drafts = 0, renewalCents = 4990 } = result.data || {};
  if (!account) {
    $("#panel-signin").hidden = false;
    return;
  }
  $("#panel-main").hidden = false;
  $("#panel-email").textContent = `Angemeldet als ${account.email}`;
  $("#panel-orders").replaceChildren(...orders.map((order) => card(order, renewalCents)));
  $("#panel-empty").hidden = orders.length > 0 || drafts > 0;
  const draftsNote = $("#panel-drafts");
  draftsNote.hidden = drafts === 0;
  draftsNote.replaceChildren(
    el("p", {}, drafts === 1 ? "Ein gespeicherter Entwurf ohne Bestellung" : `${drafts} gespeicherte Entwürfe ohne Bestellung`),
    el("a", { class: "panel-link", href: "/website-studio" }, "Zum Website-Studio"));
}

$("#panel-retry").addEventListener("click", load);
$("#panel-logout").addEventListener("click", (event) => {
  navigate(event.currentTarget, $("#panel-msg"), async () => {
    const result = await api("/logout", { method: "POST", body: {} }).catch(() => null);
    if (!result?.ok && result?.status !== 401) throw new Error("Die Abmeldung ist gerade nicht möglich. Bitte versuchen Sie es erneut.");
    clearLocalDraft();
    return "/kundenbereich";
  });
});

// Browser "Back" from the studio or Stripe can show this page as it was left, with its buttons switched off.
window.addEventListener("pageshow", (event) => { if (event.persisted) location.reload(); });

load();
