// Website-Studio (/website-studio, a page of its own): describe a business, watch the AI build the page, change it by
// chat or by clicking an element, switch versions, look at the code, then finish the website. Three AI steps are free;
// after that a package unlocks the studio, paid through Stripe: "Selbst gestalten" (39,90 €) or "Wir gestalten für Sie"
// (89,90 €), each with an optional "Social Media Start" subscription. The work is kept on the server for the visitor's
// cookie, so it survives the trip to Stripe and can be opened on other devices with the project link once paid.
// "Anmelden" (e-mail and password, Google, or a link by e-mail) saves the projects in an account, so they open on any
// device; the free steps stay without sign-in.
// Server: workers/contact-form/src/studio.js and studio-shop.js. Preview: /studio-frame (website-studio-frame.mjs).
import { describeElement, extractHtml, replaceElement, sanitizeBody } from "/website-studio-core.mjs?v=1";
import { SECTOR_IDEAS } from "/website-studio-branchen.mjs?v=1";

const STORE = "nd-website-studio-v2";
// What to do once signed in (kept in this tab over the reload or the trip to Google): {next: "checkout" | "panel", …}.
const AFTER = "nd-website-studio-after";
const API = "/api/website-studio";
const MAX_VERSIONS = 12;
const RENDER_EVERY_MS = 350;
const SYNC_AFTER_MS = 1500;
const PLAN_CENTS = { diy: 3990, service: 8990 };
const PLAN_NAMES = { diy: "Selbst gestalten (39,90 €)", service: "Wir gestalten für Sie (89,90 €)" };
const SOCIAL_FIRST_CENTS = 4990;
const SOCIAL_MONTH_CENTS = 2990;

const $ = (selector) => document.querySelector(selector);
const app = $("#v0-app");
const log = $("#v0-log");
const form = $("#v0-form");
const input = $("#v0-input");
const importForm = $("#v0-import");
const importMsg = $("#v0-import-msg");
const send = $("#v0-send");
const chips = $("#v0-chips");
const versionsSelect = $("#v0-versions");
const selectionBox = $("#v0-selection");
const selectionLabel = $("#v0-selection-label");
const selectButton = $("#v0-select");
const frame = $("#v0-frame");
const stage = $("#v0-stage");
const progress = $("#v0-progress");
const progressText = $("#v0-progress-text");
const code = $("#v0-code");
const codeText = $("#v0-code-text");
const codeLock = $("#v0-code-lock");
const meter = $("#v0-meter");
const lockBox = $("#v0-lock");
const projectBox = $("#v0-project");
const projectLink = $("#v0-project-link");
const openPackage = $("#open-package");
const packageDialog = $("#package-dialog");
const checkoutForm = $("#checkout-form");
const checkoutButton = $("#checkout");
const checkoutMsg = $("#checkout-msg");
const consents = $("#plan-consents");
const planSecure = $("#plan-secure");
const planTotal = $("#plan-total");
const planThen = $("#plan-then");
const request = $("#request");
const channels = $("#package-channels");
const handoffDialog = $("#handoff-dialog");
const handoffForm = $("#handoff-form");
const handoffIntro = $("#handoff-intro");
const handoffChannels = $("#handoff-channels");
const handoffMsg = $("#handoff-msg");
const handoffSend = $("#handoff-send");
const accountButton = $("#v0-account");
const accountDialog = $("#account-dialog");
const accountTitle = $("#account-title");
const accountIntro = $("#account-intro");
const accountOut = $("#account-out");
const accountIn = $("#account-in");
const accountForm = $("#account-form");
const accountSend = $("#account-send");
const accountMsg = $("#account-msg");
const accountInMsg = $("#account-in-msg");
const accountList = $("#account-projects");

const startIdeas = [
  ["Bäckerei", "Wir sind die Bäckerei Morgenkruste in Potsdam. Wir backen Sauerteigbrot, Brötchen und saisonale Kuchen. Die Seite soll warm und einladend wirken."],
  ["Elektriker", "Elektro Krause in Cottbus: Elektroinstallation, Wallboxen und Photovoltaik für Privat- und Gewerbekunden. Klar und modern, gern in Blau."],
  ["Physiotherapie", "Physiotherapie Bewegt in Berlin-Mitte. Krankengymnastik, manuelle Therapie und Rückentraining. Öffnungszeiten: Mo–Fr 8.00–19.00 Uhr. Ruhig und freundlich."],
  ["Yogastudio", "Yogastudio Atemraum in Leipzig mit Hatha-Yoga, Rückenyoga und Meditation. Kursplan und Probestunde wären schön. Ruhig und elegant."],
];
const editIdeas = [
  ["Wärmere Farben", "Mach die Farben wärmer"],
  ["Öffnungszeiten & Anfahrt", "Füge einen Abschnitt mit Öffnungszeiten und Anfahrt hinzu"],
  ["Größerer Hero", "Mach den Hero-Bereich größer und eindrucksvoller"],
  ["Kürzere Texte", "Schreibe alle Texte kürzer und klarer"],
];

let versions = []; // { html, label, own }
let current = -1;
let chat = []; // { role: "user" | "studio", text }
let selection = null; // { index, label, html }
let busy = false;
let brief = "";
let frameReady = false;
let pending = null;
let offer = { paywall: false, free: 3, paidPrompts: 200 };
let project = null; // the server's view of this visitor's project: { status, paid, plan, social, left, email, handoffSent, link, ref }
let syncTimer = 0;
let account = null; // signed in: { email, projects: [{ id, paid, prompts, updatedAt, brief, versions, current }] }

const hasOwn = () => versions.some((version) => version.own);
const euro = (cents) => `${(cents / 100).toFixed(2).replace(".", ",")} €`;
const steps = (count) => `${count} ${count === 1 ? "KI-Schritt" : "KI-Schritte"}`;
const isLocked = () => offer.paywall && !project?.paid && freeLeft() <= 0;
function freeLeft() {
  if (!offer.paywall) return Infinity;
  return typeof project?.left === "number" ? project.left : offer.free;
}

// All tabs share one project cookie. Every request names the project this tab shows, so the server refuses to save
// into another project that was opened in a second tab meanwhile ("other_project").
const projectHeader = () => (project?.ref ? { "X-Studio-Project": project.ref } : {});
const MOVED_TEXT = "In einem anderen Tab wurde inzwischen ein anderes Projekt geöffnet. Damit nichts überschrieben wird, speichert dieser Tab nicht mehr. Bitte laden Sie die Seite neu.";
let moved = false;

function projectMoved() {
  if (moved) return;
  moved = true;
  clearTimeout(syncTimer);
  addMessage("studio", MOVED_TEXT);
}

async function api(path, { method = "GET", body } = {}) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: { ...projectHeader(), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 409 && data.error === "other_project") projectMoved();
  return { ok: response.ok, status: response.status, data };
}

// ---------- the preview frame ----------

// Either side may be first: the frame says "ready" when its script runs, and answers our "ping". The page to show is
// kept in `pending` and sent again on every "ready", so a reloaded frame catches up too.
window.addEventListener("message", (event) => {
  if (event.origin !== location.origin || event.source !== frame.contentWindow) return;
  const message = event.data || {};
  if (message.type === "ready") {
    frameReady = true;
    if (pending) showInFrame(pending.html, pending.keepScroll);
    if (selectButton.getAttribute("aria-pressed") === "true") toFrame({ type: "select-mode", on: true });
  }
  if (message.type === "select" && Number.isInteger(message.index)) {
    selection = { index: message.index, label: message.label || describeElement("", ""), html: String(message.html || "") };
    showSelection();
    input.focus();
  }
});

const toFrame = (message) => frame.contentWindow?.postMessage(message, location.origin);
frame.addEventListener("load", () => toFrame({ type: "ping" }));
toFrame({ type: "ping" });

/** While the answer streams in, only up to the last complete tag (no half attributes in the preview). */
const completeTags = (html) => html.slice(0, html.lastIndexOf(">") + 1);

function showInFrame(html, keepScroll = false) {
  pending = { html, keepScroll };
  if (frameReady) toFrame({ type: "render", html, keepScroll });
}

// ---------- chat ----------

function addMessage(role, text) {
  chat.push({ role, text });
  renderLog();
  save();
  return chat.length - 1;
}

function renderLog() {
  log.replaceChildren(...chat.map(({ role, text }) => {
    const item = document.createElement("li");
    item.className = `v0-msg v0-msg-${role}`;
    const who = document.createElement("span");
    who.className = "v0-who";
    who.textContent = role === "user" ? "Sie" : "Studio";
    const body = document.createElement("p");
    body.textContent = text;
    item.append(who, body);
    return item;
  }));
  log.scrollTop = log.scrollHeight;
}

function renderChips() {
  const own = hasOwn();
  const ideas = own ? editIdeas : startIdeas;
  chips.replaceChildren(...ideas.map(([label, text]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => {
      input.value = text;
      input.focus();
    });
    return button;
  }));
  input.placeholder = selection ? "Was soll sich an diesem Element ändern?"
    : own ? "Was soll sich ändern? Z. B. „Mach die Überschrift kürzer“ oder „Füge eine Preisliste hinzu“"
    : "Beschreiben Sie Ihr Unternehmen: Name, Ort, Angebot, gewünschter Stil …";
  send.textContent = own ? "Ändern" : "Erstellen";
}

function showSelection() {
  selectionBox.hidden = !selection;
  selectionLabel.textContent = selection ? `Ausgewählt: ${selection.label}` : "";
  renderChips();
}

function clearSelection() {
  selection = null;
  toFrame({ type: "clear-selection" });
  showSelection();
}

$("#v0-selection-clear").addEventListener("click", clearSelection);

// ---------- versions and code ----------

function setVersion(index, keepScroll = false) {
  current = index;
  const version = versions[index];
  showInFrame(version.html, keepScroll);
  versionsSelect.replaceChildren(...versions.map((entry, position) => {
    const option = document.createElement("option");
    option.value = String(position);
    option.textContent = `v${position + 1} · ${entry.label}`;
    return option;
  }));
  versionsSelect.value = String(index);
  versionsSelect.disabled = versions.length < 2;
  app.dataset.state = hasOwn() ? "own" : "start";
  updateShop();
  renderChips();
}

function addVersion(html, label) {
  versions = versions.filter((version) => version.own);
  versions.push({ html, label, own: true });
  if (versions.length > MAX_VERSIONS) versions = versions.slice(-MAX_VERSIONS);
  setVersion(versions.length - 1, true);
  save();
}

versionsSelect.addEventListener("change", () => {
  clearSelection();
  setVersion(Number(versionsSelect.value));
  save();
});

for (const tab of document.querySelectorAll("[data-tab]")) {
  tab.addEventListener("click", () => {
    const codeView = tab.dataset.tab === "code";
    for (const other of document.querySelectorAll("[data-tab]")) other.setAttribute("aria-selected", String(other === tab));
    code.hidden = !codeView;
    stage.hidden = codeView;
  });
}

$("#v0-copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(codeText.textContent);
    $("#v0-copy").textContent = "Kopiert";
    setTimeout(() => { $("#v0-copy").textContent = "Kopieren"; }, 1600);
  } catch { /* clipboard blocked */ }
});

for (const button of document.querySelectorAll("[data-device]")) {
  button.addEventListener("click", () => {
    stage.dataset.device = button.dataset.device;
    for (const other of document.querySelectorAll("[data-device]")) other.setAttribute("aria-pressed", String(other === button));
  });
}

selectButton.addEventListener("click", () => {
  const on = selectButton.getAttribute("aria-pressed") !== "true";
  selectButton.setAttribute("aria-pressed", String(on));
  toFrame({ type: "select-mode", on });
  if (!on) clearSelection();
});

$("#v0-full").addEventListener("click", () => {
  const canvas = $(".v0-canvas");
  if (document.fullscreenElement) document.exitFullscreen();
  else canvas.requestFullscreen?.().catch(() => {});
});

// ---------- talking to the AI ----------

async function stream(body, onText) {
  const response = await fetch(API, {
    method: "POST",
    headers: { ...projectHeader(), "Content-Type": "application/json" },
    body: JSON.stringify(body),
    credentials: "same-origin",
  });
  if (!response.ok || !response.body) {
    const error = await response.json().catch(() => ({}));
    throw Object.assign(new Error(error.error || "unavailable"), { code: error.error || "unavailable", status: response.status });
  }
  noteLeft(response.headers.get("X-Studio-Left"));
  const ref = response.headers.get("X-Studio-Project");
  if (ref && project) project.ref = ref;
  const header = response.headers.get("X-Studio-Images");
  const images = header === null ? null : new Set(header.split(" ").filter(Boolean));
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let last = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    if (Date.now() - last > RENDER_EVERY_MS) {
      last = Date.now();
      onText(text, images);
    }
  }
  text += decoder.decode();
  onText(text, images);
  return { text, images };
}

/** Our photos only where the server says they fit (X-Studio-Images); any other <img> becomes a visible
 *  placeholder for the customer's own photo. `allowed` null (an older Worker): the page stays as it is. */
function keepImages(html, allowed) {
  if (!allowed || !html) return html;
  const doc = new DOMParser().parseFromString(`<!doctype html><body>${html}</body>`, "text/html");
  const wrong = [...doc.body.querySelectorAll("img")].filter((img) => {
    const src = new URL(img.getAttribute("src") || "", location.origin);
    return src.origin !== location.origin || !allowed.has(src.pathname);
  });
  for (const img of wrong) {
    // One of our photos in the wrong place: its alt text describes that photo, not the wanted one.
    const ours = new URL(img.getAttribute("src") || "", location.origin).pathname.startsWith("/assets/website-draft/");
    const alt = ours ? "" : (img.getAttribute("alt") || "").trim();
    const box = doc.createElement("div");
    box.className = `${img.getAttribute("class") || ""} flex min-h-48 items-center justify-center rounded-2xl bg-slate-100 p-6 text-center text-sm text-slate-500`.trim();
    box.setAttribute("role", "img");
    box.setAttribute("aria-label", alt || "Platz für Ihr Foto");
    box.textContent = `[Ihr Foto${alt ? `: ${alt}` : ""}]`;
    img.replaceWith(box);
  }
  return wrong.length ? doc.body.innerHTML.trim() : html;
}

/** After an AI step the server has a project for this visitor and says how many steps are left (with the paywall on). */
function noteLeft(header) {
  project = project || { status: "free", paid: false, plan: null, social: false, left: null, email: "", handoffSent: false, link: null };
  const left = header === null || header === "" ? null : Number(header);
  if (Number.isFinite(left)) project.left = left;
  updateShop();
}

const errorText = (error) => ({
  daily: "Das kostenlose KI-Kontingent für heute ist erreicht. Morgen geht es weiter, oder Sie schalten das Studio über „Website fertigstellen“ frei.",
  rate: "Sie haben in kurzer Zeit viele Änderungen geschickt. Bitte warten Sie ein paar Minuten.",
  free_ip: "Von Ihrem Anschluss wurden heute schon viele kostenlose Entwürfe erstellt. Schalten Sie das Studio über „Website fertigstellen“ frei, oder versuchen Sie es morgen wieder.",
  locked: "Ihre kostenlosen KI-Schritte sind aufgebraucht. Ihr Entwurf bleibt gespeichert: Wählen Sie unter „Website fertigstellen“, wie es weitergeht.",
  paid_limit: "Sie haben alle KI-Schritte Ihres Pakets genutzt. Schreiben Sie uns über „Hilfe“, wir machen gern mit Ihnen weiter.",
  ai_disabled: "Die KI ist gerade nicht verfügbar. Schreiben Sie uns gern über „Hilfe“.",
}[error.code] || "Das hat nicht geklappt. Bitte versuchen Sie es noch einmal.");

function setBusy(on, text = "") {
  busy = on;
  send.disabled = on;
  input.disabled = on;
  versionsSelect.disabled = on || versions.length < 2;
  progress.hidden = !on;
  progressText.textContent = text;
  app.toggleAttribute("aria-busy", on);
  updateShop();
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = input.value.trim();
  if (busy || text.length < 3) return;
  if (isLocked()) {
    openShop();
    return;
  }
  const own = hasOwn();
  if (!own && text.length < 15) {
    addMessage("studio", "Erzählen Sie mir etwas mehr: Wie heißt Ihr Unternehmen, wo sind Sie und was bieten Sie an?");
    return;
  }
  input.value = "";
  addMessage("user", selection ? `${selection.label} → ${text}` : text);

  const base = own ? versions[current].html : "";
  const part = own && selection ? selection : null;
  const mode = !own ? "create" : part ? "part" : "edit";
  if (mode === "create") brief = text;
  setBusy(true, mode === "create" ? "Die KI entwirft Ihre Website. Sie sehen sie hier entstehen …"
    : mode === "part" ? "Die KI überarbeitet das ausgewählte Element …"
    : "Die KI setzt Ihre Änderung um …");

  try {
    const { text: answer, images } = await stream(
      mode === "create" ? { mode, brief: text }
        : mode === "part" ? { mode, html: part.html, page: base, instruction: text }
        : { mode, html: base, instruction: text },
      (partial, allowed) => {
        const html = extractHtml(partial);
        if (!html) return;
        if (mode === "part") {
          const page = replaceElement(base, part.index, html);
          if (page) showInFrame(keepImages(page, allowed), true);
        } else if (completeTags(html)) {
          showInFrame(keepImages(completeTags(html), allowed), mode !== "create");
        }
      },
    );
    const html = extractHtml(answer);
    const page = mode === "part" ? replaceElement(base, part.index, html) : html;
    const clean = page ? keepImages(sanitizeBody(page), images) : "";
    if (clean.length < 40) throw Object.assign(new Error("empty"), { code: "empty" });
    addVersion(clean, mode === "create" ? "Erster Entwurf" : text.length > 34 ? `${text.slice(0, 33)}…` : text);
    addMessage("studio", doneText(mode));
    if (mode === "create") {
      window.ndTrackStudio?.("studio_draft_created");
      const missing = missingFacts(text, clean);
      if (missing.length) addMessage("studio", `Bitte prüfen: ${missing.join(" und ")} aus Ihrer Beschreibung ${missing.length > 1 ? "fehlen" : "fehlt"} noch auf der Seite. Schreiben Sie mir z. B. „Füge im Kontaktbereich ${missing[0]} ein“.`);
    }
    if (part) clearSelection();
  } catch (error) {
    if (error.code === "other_project") projectMoved();
    else addMessage("studio", errorText(error));
    if (versions[current]) showInFrame(versions[current].html, true);
    if (!own) input.value = text;
    if (error.code === "locked") noteLeft("0");
    if (error.code === "locked" || error.code === "free_ip") {
      updateShop();
      setTimeout(openShop, 300);
    }
  }
  setBusy(false);
  if (!isLocked()) input.focus();
});

// ---------- "Schon eine Website?": the facts of the current website as the description ----------

const importError = (code) => ({
  consent: "Bitte bestätigen Sie, dass Sie die Inhalte dieser Website verwenden dürfen.",
  url: "Bitte geben Sie eine Webadresse ein, z. B. www.ihre-firma.de.",
  rate: "Zu viele Versuche in kurzer Zeit. Bitte warten Sie ein paar Minuten.",
  blocked: "Diese Website lässt sich von uns nicht automatisch lesen. Beschreiben Sie Ihr Unternehmen einfach unten in ein paar Sätzen.",
  empty: "Auf dieser Website konnten wir kaum Text lesen (sie wird wohl erst im Browser aufgebaut). Beschreiben Sie Ihr Unternehmen einfach unten in ein paar Sätzen.",
  not_html: "Unter dieser Adresse ist keine Website. Prüfen Sie die Adresse.",
}[code] || "Diese Website war nicht erreichbar. Prüfen Sie die Adresse, oder beschreiben Sie Ihr Unternehmen einfach unten in ein paar Sätzen.");

importForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (busy) return;
  const url = importForm.elements.url.value.trim();
  if (!url) { showMessage(importMsg, importError("url")); importForm.elements.url.focus(); return; }
  if (!importForm.elements.allowed.checked) { showMessage(importMsg, importError("consent")); return; }
  showMessage(importMsg, "");
  const button = $("#v0-import-send");
  button.disabled = true;
  button.textContent = "Wird gelesen …";
  try {
    const { ok, data } = await api("/import", { method: "POST", body: { url, allowed: true } });
    if (ok && typeof data.brief === "string") {
      input.value = data.brief;
      addMessage("studio", importSummary(data));
      input.focus();
    } else {
      showMessage(importMsg, importError(data.error));
    }
  } catch {
    showMessage(importMsg, importError("network"));
  }
  button.disabled = false;
  button.textContent = "Übernehmen";
});

function importSummary({ host, facts }) {
  const got = [
    facts.name && "Name", (facts.street || facts.plz) && "Adresse", facts.phone && "Telefon", facts.email && "E-Mail",
    facts.hours && "Öffnungszeiten", facts.services?.length && "Leistungen",
  ].filter(Boolean);
  const lacking = [!facts.phone && "Telefon", !(facts.street || facts.plz) && "Adresse", !facts.hours && "Öffnungszeiten"].filter(Boolean);
  return `Ich habe ${host} gelesen${got.length ? ` und ${got.join(", ")} übernommen` : ""}. Fotos und Logo übernehme ich nicht. `
    + `Prüfen Sie die Beschreibung unten, ergänzen Sie ${lacking.length ? lacking.join(", ") + " und " : ""}Ihren Wunsch-Stil, und klicken Sie auf „Erstellen“.`;
}

/** Phone, e-mail and postcode named in the description ("Telefon: …") that the new page does not show. */
function missingFacts(description, html) {
  const text = new DOMParser().parseFromString(html, "text/html").body.textContent || "";
  const digits = (value) => value.replace(/\D/g, "").replace(/^49/, "0");
  const fact = (label) => (description.match(new RegExp(`^${label}:\\s*(.+)$`, "m")) || [])[1]?.trim() || "";
  const missing = [];
  const phone = fact("Telefon");
  if (phone && digits(phone).length >= 6 && !digits(text).includes(digits(phone).replace(/^0/, ""))) missing.push(`die Telefonnummer ${phone}`);
  const email = fact("E-Mail");
  if (email && !text.toLowerCase().includes(email.toLowerCase())) missing.push(`die E-Mail-Adresse ${email}`);
  const plz = (fact("Adresse").match(/\b\d{5}\b/) || [])[0];
  if (plz && !text.includes(plz)) missing.push(`die Adresse ${fact("Adresse")}`);
  return missing;
}

function doneText(mode) {
  const first = mode === "create"
    ? "Ihr erster Entwurf ist fertig. Schreiben Sie mir, was sich ändern soll, oder klicken Sie auf „Element auswählen“ und dann auf einen Bereich der Seite."
    : "Erledigt. Ältere Versionen finden Sie oben unter „Version“.";
  if (!offer.paywall || project?.paid) return first;
  const left = freeLeft();
  if (left <= 0) return `${first} Das war Ihr letzter kostenloser KI-Schritt. Ihr Entwurf bleibt gespeichert; unter „Website fertigstellen“ geht es weiter.`;
  return `${first} Noch ${left} kostenlose${left === 1 ? "r" : ""} ${left === 1 ? "KI-Schritt" : "KI-Schritte"}.`;
}

input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    form.requestSubmit();
  }
  if (event.key === "Escape" && selection) clearSelection();
});

// ---------- free steps, lock and the project link ----------

function updateShop() {
  const paid = Boolean(project?.paid);
  const locked = isLocked();
  lockBox.hidden = !locked;
  form.hidden = locked;
  importForm.hidden = locked || hasOwn();
  if (locked && selection) clearSelection();

  const left = freeLeft();
  const free = project?.free ?? offer.free;
  meter.hidden = !offer.paywall || locked;
  meter.textContent = paid ? `Studio freigeschaltet · noch ${steps(left)}`
    : left >= free ? `${free} kostenlose KI-Schritte: Ihr erster Entwurf und ${free - 1} Änderungen.`
    : `Noch ${left} von ${free} kostenlosen KI-Schritten.`;
  meter.classList.toggle("is-low", !paid && left === 1);

  const codeLocked = offer.paywall && !paid;
  codeLock.hidden = !codeLocked;
  code.classList.toggle("is-locked", codeLocked);
  codeText.textContent = codeLocked ? "" : versions[current]?.html || "";

  projectBox.hidden = !project?.link;
  projectLink.value = project?.link || "";

  openPackage.disabled = busy;
  openPackage.textContent = !paid ? "Website fertigstellen"
    : project.handoffSent ? "Angaben ergänzen"
    : project.plan === "service" ? "Angaben senden"
    : "Veröffentlichen lassen";
  updatePlan();
}

$("#v0-project-copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(projectLink.value);
    $("#v0-project-copy").textContent = "Kopiert";
    setTimeout(() => { $("#v0-project-copy").textContent = "Kopieren"; }, 1600);
  } catch {
    projectLink.select();
  }
});

/** "Website fertigstellen": the packages before payment, the details form after it. */
function openShop() {
  if (project?.paid) return openHandoff();
  if (!packageDialog.open) {
    showMessage(checkoutMsg, "");
    updatePlan();
    packageDialog.showModal();
  }
}

openPackage.addEventListener("click", openShop);
for (const button of document.querySelectorAll("[data-open-package]")) button.addEventListener("click", openShop);
for (const button of document.querySelectorAll("[data-package-close]")) button.addEventListener("click", () => packageDialog.close());
for (const button of document.querySelectorAll("[data-handoff-close]")) button.addEventListener("click", () => handoffDialog.close());
for (const dialog of [packageDialog, handoffDialog]) {
  dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
}

function showMessage(box, text, good = false) {
  box.hidden = !text;
  box.textContent = text;
  box.classList.toggle("is-good", good);
}

// ---------- packages and payment ----------

function chosenPlan() {
  return PLAN_CENTS[checkoutForm.elements.plan.value] ? checkoutForm.elements.plan.value : "diy";
}

function updatePlan() {
  const plan = chosenPlan();
  const social = checkoutForm.elements.social.checked;
  planTotal.textContent = euro(PLAN_CENTS[plan] + (social ? SOCIAL_FIRST_CENTS : 0));
  planThen.textContent = social ? `danach ${euro(SOCIAL_MONTH_CENTS)} im Monat für Social Media, monatlich kündbar` : "einmalig";
  channels.disabled = !social;
  channels.hidden = !social;
  const pay = offer.paywall;
  consents.hidden = !pay;
  $("#checkout-login").hidden = !pay || Boolean(account);
  planSecure.hidden = !pay;
  checkoutButton.hidden = !pay;
  checkoutButton.disabled = busy;
  request.className = pay ? "link-button" : "primary";
  request.textContent = pay ? "Lieber ein individuelles Angebot anfragen" : "Unverbindlich anfragen";
  request.disabled = busy;
}

checkoutForm.addEventListener("change", () => {
  updatePlan();
  save();
});

const checkoutError = (code) => ({
  consent: "Bitte bestätigen Sie beide Punkte, damit wir mit Ihrer Website starten können.",
  rate: "Zu viele Versuche in kurzer Zeit. Bitte warten Sie ein paar Minuten.",
  payment_off: "Die Online-Zahlung ist gerade nicht verfügbar. Fragen Sie gern unverbindlich ein Angebot an.",
  payment_pending: "Ihre Zahlung für dieses Projekt ist eingegangen und wird von der Bank noch bestätigt. Sie bekommen eine E-Mail, sobald es weitergeht.",
  other_project: MOVED_TEXT,
  other_account: "Dieses Projekt ist unter einer anderen E-Mail-Adresse gespeichert. Melden Sie sich mit dieser Adresse an, um es zu bestellen.",
}[code] || "Die Zahlungsseite konnte nicht geöffnet werden. Bitte versuchen Sie es noch einmal oder schreiben Sie uns über „Fragen?“.");

function trackStudioCheckout(event, plan, social, cents, transactionId = "") {
  if (!Object.hasOwn(PLAN_CENTS, plan) || !Number.isSafeInteger(cents) || cents <= 0) return;
  const netCents = Math.round(cents / 1.19);
  const value = netCents / 100;
  const details = {
    currency: "EUR",
    value,
    items: [{
      item_id: `studio-${plan}${social ? "-social" : ""}`,
      item_name: "Website-Studio",
      price: value,
      quantity: 1,
    }],
  };
  if (transactionId) {
    details.transaction_id = transactionId;
    details.tax = (cents - netCents) / 100;
  }
  return window.ndTrackStudio?.(event, details, event === "begin_checkout");
}

checkoutForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!offer.paywall || busy || checkoutButton.disabled) return;
  const fields = checkoutForm.elements;
  if (!fields.terms.checked || !fields.start.checked) {
    showMessage(checkoutMsg, checkoutError("consent"));
    return;
  }
  if (!account) return signInToOrder();
  showMessage(checkoutMsg, "");
  checkoutButton.disabled = true;
  checkoutButton.textContent = "Weiter zur Zahlung …";
  const plan = chosenPlan();
  const social = fields.social.checked;
  try {
    await syncNow();
    const { ok, data } = await api("/checkout", {
      method: "POST",
      body: { plan, social, terms: true, start: true },
    });
    if (ok && typeof data.url === "string" && /^https?:\/\//.test(data.url)) {
      save();
      await trackStudioCheckout("begin_checkout", plan, social, PLAN_CENTS[plan] + (social ? SOCIAL_FIRST_CENTS : 0));
      location.assign(data.url);
      return;
    }
    if (data.error === "paid") {
      await loadProject();
      packageDialog.close();
      openShop();
    } else if (data.error === "signed_out") {
      account = null;
      checkoutButton.disabled = false;
      checkoutButton.textContent = "Zahlungspflichtig bestellen";
      signInToOrder();
      return;
    } else {
      showMessage(checkoutMsg, checkoutError(data.error));
    }
  } catch {
    showMessage(checkoutMsg, checkoutError("network"));
  }
  checkoutButton.disabled = false;
  checkoutButton.textContent = "Zahlungspflichtig bestellen";
});

/** Ordering needs an account: sign in (or make one) first, then the order goes on where it stopped. */
function signInToOrder() {
  remember({
    next: "checkout",
    plan: chosenPlan(),
    social: checkoutForm.elements.social.checked,
    channels: Array.from(channels.querySelectorAll("input:checked"), (field) => field.value),
  });
  save();
  packageDialog.close();
  accountPurpose = "order";
  accountMode = "register";
  openAccount();
}

function remember(after) {
  try { sessionStorage.setItem(AFTER, JSON.stringify(after)); } catch { /* blocked: the visitor clicks again after signing in */ }
}

function takeAfter() {
  try {
    const after = JSON.parse(sessionStorage.getItem(AFTER) || "null");
    sessionStorage.removeItem(AFTER);
    return after && typeof after === "object" ? after : null;
  } catch {
    return null;
  }
}

// A free, non-binding request instead of paying online (and the only way while online payment is off).
request.addEventListener("click", async () => {
  if (request.disabled) return;
  request.disabled = true;
  const original = request.textContent;
  request.textContent = "Entwurf wird gespeichert …";
  let link = "";
  if (hasOwn()) {
    try {
      const response = await fetch(`${API}/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ html: versions[current].html }),
      });
      if (response.ok) link = (await response.json()).link || "";
    } catch { /* the request still goes out, without the link */ }
  }
  request.textContent = original;
  request.disabled = busy;

  const plan = chosenPlan();
  const social = checkoutForm.elements.social.checked;
  const selectedChannels = Array.from(channels.querySelectorAll("input:checked"), (field) => field.value);
  const wishes = chat.filter((entry) => entry.role === "user").slice(1).map((entry) => `- ${entry.text}`);
  const message = [
    "Ich möchte ein unverbindliches Angebot für meine Website erhalten.",
    "",
    `Meine Beschreibung: ${brief || chat.find((entry) => entry.role === "user")?.text || ""}`,
    "",
    link ? `Mein Entwurf aus dem Website-Studio: ${link}` : hasOwn() ? "Mein Entwurf aus dem Website-Studio konnte nicht gespeichert werden." : "Ich habe im Website-Studio noch keinen Entwurf erstellt.",
    "",
    `Gewünschtes Paket: ${PLAN_NAMES[plan]}`,
    ...(social ? [`Dazu: Social Media Start (49,90 € im ersten Monat, danach 29,90 € im Monat)`, `Social-Media-Kanäle: ${selectedChannels.join(", ") || "Noch offen"}`] : []),
    ...(wishes.length ? ["", "Meine Änderungswünsche im Studio:", ...wishes] : []),
  ].join("\n").slice(0, 3900);
  const company = (versions[current]?.own ? versions[current].html.match(/<(?:header|nav)[\s\S]*?>([^<]{2,60})</i)?.[1] || "" : "").trim();
  try {
    sessionStorage.setItem("nd-website-draft", JSON.stringify({ company, message, businessPackage: true }));
    packageDialog.close();
    document.dispatchEvent(new CustomEvent("nd:website-draft-request"));
  } catch {
    const mail = new URL("mailto:info@narli-digital.de");
    mail.searchParams.set("subject", "Website-Studio: Angebot");
    mail.searchParams.set("body", message);
    location.assign(mail.href.replaceAll("+", "%20"));
  }
});

// ---------- after payment: the details for publishing ----------

function openHandoff() {
  if (handoffDialog.open) return;
  handoffIntro.textContent = project?.plan === "service"
    ? "Schicken Sie uns Ihre Angaben und Wünsche. Wir gestalten Ihre Website auf Basis Ihres Entwurfs fertig, veröffentlichen sie und melden uns bei Ihnen."
    : "Ist Ihre Website fertig gestaltet? Schicken Sie uns Ihre Angaben. Wir veröffentlichen die gerade gewählte Version Ihres Entwurfs und melden uns bei Ihnen.";
  const fields = handoffForm.elements;
  if (!fields.email.value && project?.email) fields.email.value = project.email;
  const social = Boolean(project?.social);
  handoffChannels.hidden = !social;
  handoffChannels.disabled = !social;
  const chosen = new Set(Array.from(channels.querySelectorAll("input:checked"), (field) => field.value));
  if (social && !handoffChannels.querySelector("input:checked")) {
    for (const field of handoffChannels.querySelectorAll("input")) field.checked = chosen.has(field.value);
  }
  showMessage(handoffMsg, "");
  handoffDialog.showModal();
}

const handoffError = (code) => ({
  name: "Bitte geben Sie Ihren Namen an.",
  email: "Bitte geben Sie eine gültige E-Mail-Adresse an.",
  rate: "Zu viele Versuche in kurzer Zeit. Bitte warten Sie ein paar Minuten.",
  not_paid: "Für dieses Projekt ist noch keine Zahlung eingegangen.",
  other_project: MOVED_TEXT,
}[code] || "Das hat nicht geklappt. Bitte versuchen Sie es noch einmal oder schreiben Sie an info@narli-digital.de.");

handoffForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const fields = handoffForm.elements;
  if (fields.name.value.trim().length < 2) return showMessage(handoffMsg, handoffError("name"));
  if (!fields.email.checkValidity() || !fields.email.value.trim()) return showMessage(handoffMsg, handoffError("email"));
  handoffSend.disabled = true;
  handoffSend.textContent = "Wird gesendet …";
  try {
    await syncNow();
    const { ok, data } = await api("/handoff", {
      method: "POST",
      body: {
        name: fields.name.value, email: fields.email.value, phone: fields.phone.value, company: fields.company.value,
        domain: fields.domain.value, message: fields.message.value,
        channels: Array.from(handoffChannels.querySelectorAll("input:checked"), (field) => field.value),
      },
    });
    if (ok) {
      project.handoffSent = true;
      handoffDialog.close();
      addMessage("studio", project.plan === "service"
        ? "Danke! Ihre Angaben und Ihr Entwurf sind bei uns. Wir melden uns innerhalb von zwei Werktagen und gestalten Ihre Website fertig."
        : "Danke! Ihre Angaben und Ihr Entwurf sind bei uns. Wir melden uns innerhalb von zwei Werktagen und veröffentlichen Ihre Website.");
      updateShop();
    } else {
      showMessage(handoffMsg, handoffError(data.error));
    }
  } catch {
    showMessage(handoffMsg, handoffError("network"));
  }
  handoffSend.disabled = false;
  handoffSend.textContent = "Angaben senden";
});

// ---------- accounts: e-mail and password, Google, or a sign-in link by e-mail ----------

const INTRO_OUT = accountIntro.textContent;
const INTRO_ORDER = "Für die Bestellung brauchen Sie ein kostenloses Konto. Erstellen Sie eins oder melden Sie sich an; danach geht es direkt weiter. Ihr Entwurf bleibt erhalten.";
const INTRO_PANEL = "Melden Sie sich an, um Ihren Kundenbereich zu öffnen: Stand Ihrer Website, Änderungen, Rechnungen und Abo.";
let accountPurpose = null; // "order" or "panel": why the dialog asks to sign in
const NOTE_KEY = "nd-website-studio-note";
let accountMode = "login"; // or "register"
let methods = { google: false, minPassword: 8 };

function updateAccount() {
  accountButton.textContent = account ? "Meine Projekte" : "Anmelden";
  accountButton.title = account ? `Angemeldet als ${account.email}` : "";
  const signedIn = Boolean(account);
  accountOut.hidden = signedIn;
  accountIn.hidden = !signedIn;
  accountTitle.textContent = signedIn ? "Ihre Projekte" : accountMode === "register" ? "Konto erstellen" : "Anmelden";
  accountIntro.textContent = signedIn ? `Angemeldet als ${account.email}. Ihre Projekte sind gespeichert und auf jedem Gerät abrufbar.`
    : accountPurpose === "order" ? INTRO_ORDER : accountPurpose === "panel" ? INTRO_PANEL : INTRO_OUT;
  $("#account-google-box").hidden = !methods.google;
  for (const button of document.querySelectorAll("[data-account-mode]")) button.setAttribute("aria-pressed", String(button.dataset.accountMode === accountMode));
  accountSend.textContent = accountMode === "register" ? "Konto erstellen" : "Anmelden";
  accountForm.elements.password.autocomplete = accountMode === "register" ? "new-password" : "current-password";
  $("#account-hint").hidden = accountMode !== "register";
  if (!signedIn) return;
  $("#password-summary").textContent = account.hasPassword ? "Passwort ändern" : "Passwort festlegen";
  const when = (ms) => new Date(ms).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const items = account.projects.map((entry) => {
    const item = document.createElement("li");
    item.classList.toggle("is-current", entry.current);
    const text = document.createElement("span");
    text.className = "account-project";
    const title = document.createElement("strong");
    title.textContent = entry.brief || (entry.versions ? "Projekt ohne Beschreibung" : "Noch kein Entwurf");
    const meta = document.createElement("small");
    meta.textContent = `${when(entry.updatedAt)} · ${entry.paid ? "bezahlt" : `${steps(entry.prompts)} genutzt`}`;
    text.append(title, meta);
    let action;
    if (entry.current) {
      action = document.createElement("span");
      action.className = "account-here";
      action.textContent = "Hier geöffnet";
    } else {
      action = document.createElement("button");
      action.type = "button";
      action.className = "v0-tool";
      action.textContent = "Öffnen";
      action.addEventListener("click", () => openAccountProject(entry.id, action));
    }
    item.append(text, action);
    return item;
  });
  if (!items.length) {
    const empty = document.createElement("li");
    empty.textContent = "Noch kein Projekt. Ihr erster Entwurf wird automatisch hier gespeichert.";
    items.push(empty);
  }
  accountList.replaceChildren(...items);
}

async function loadAccount() {
  const { ok, data } = await api("/account");
  if (ok) {
    account = data.account || null;
    if (data.methods) methods = { ...methods, ...data.methods };
  }
  updateAccount();
}

async function openAccount() {
  if (busy) return;
  showMessage(accountMsg, "");
  showMessage(accountInMsg, "");
  updateAccount();
  if (!accountDialog.open) accountDialog.showModal();
  if (account) {
    try { await syncNow(); await loadAccount(); } catch { /* the list as it was */ }
  } else {
    accountForm.elements.email.value ||= project?.email || "";
    (accountForm.elements.email.value ? accountForm.elements.password : accountForm.elements.email).focus();
  }
}

accountButton.addEventListener("click", openAccount);
for (const button of document.querySelectorAll("[data-open-account]")) button.addEventListener("click", openAccount);
for (const button of document.querySelectorAll("[data-account-close]")) button.addEventListener("click", () => accountDialog.close());
// Closed without signing in: the order (or the panel) does not go on by itself later.
accountDialog.addEventListener("close", () => {
  if (account) return;
  accountPurpose = null;
  takeAfter();
});
accountDialog.addEventListener("click", (event) => { if (event.target === accountDialog) accountDialog.close(); });
for (const button of document.querySelectorAll("[data-account-mode]")) {
  button.addEventListener("click", () => {
    accountMode = button.dataset.accountMode;
    showMessage(accountMsg, "");
    updateAccount();
  });
}

const accountError = (error) => ({
  email: "Bitte prüfen Sie Ihre E-Mail-Adresse.",
  password: `Das Passwort braucht mindestens ${methods.minPassword} Zeichen.`,
  wrong: "E-Mail-Adresse oder Passwort stimmt nicht. Passwort vergessen? Dann lassen Sie sich unten einen Anmelde-Link schicken.",
  exists: "Zu dieser E-Mail-Adresse gibt es schon ein Konto. Bitte melden Sie sich an, mit Google oder mit einem Anmelde-Link.",
  rate: "Zu viele Versuche in kurzer Zeit. Bitte versuchen Sie es später noch einmal.",
  mail: "Die E-Mail konnte gerade nicht gesendet werden. Bitte versuchen Sie es später noch einmal oder schreiben Sie uns über „Hilfe“.",
}[error] || "Das hat leider nicht geklappt. Bitte prüfen Sie Ihre Verbindung und versuchen Sie es noch einmal.");

const validEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

/** Signed in (password, new account): the server opened the right project; start again with it. */
function signedInReload(note) {
  try {
    sessionStorage.removeItem(STORE);
    sessionStorage.setItem(NOTE_KEY, note);
  } catch { /* blocked */ }
  location.reload();
}

accountForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const email = accountForm.elements.email.value.trim();
  const password = accountForm.elements.password.value;
  if (!validEmail(email)) { showMessage(accountMsg, accountError("email")); return; }
  if (password.length < (accountMode === "register" ? methods.minPassword : 1)) { showMessage(accountMsg, accountError(accountMode === "register" ? "password" : "wrong")); return; }
  const registering = accountMode === "register";
  accountSend.disabled = true;
  try {
    await syncNow().catch(() => {});
    const { ok, data } = await api(registering ? "/register" : "/password-login", { method: "POST", body: { email, password } });
    if (ok) {
      if (registering) await window.ndTrackStudio?.("sign_up", { method: "email_password" }, true);
      signedInReload(registering ? "registered" : "signed-in");
      return;
    }
    showMessage(accountMsg, accountError(data.error));
  } catch {
    showMessage(accountMsg, accountError("network"));
  }
  accountSend.disabled = false;
});

$("#account-link").addEventListener("click", async () => {
  const email = accountForm.elements.email.value.trim();
  if (!validEmail(email)) {
    showMessage(accountMsg, "Geben Sie oben Ihre E-Mail-Adresse ein; wir schicken Ihnen dann einen Anmelde-Link.");
    accountForm.elements.email.focus();
    return;
  }
  const button = $("#account-link");
  button.disabled = true;
  try {
    await syncNow().catch(() => {});
    const { ok, data } = await api("/login", { method: "POST", body: { email } });
    showMessage(accountMsg, ok
      ? `Wir haben Ihnen einen Anmelde-Link an ${email} geschickt. Er gilt ${data.minutes || 30} Minuten. Öffnen Sie ihn auf dem Gerät, auf dem Sie weiterarbeiten möchten; Ihr Projekt ist dann dort.`
      : accountError(data.error), ok);
  } catch {
    showMessage(accountMsg, accountError("network"));
  }
  button.disabled = false;
});

$("#account-google").addEventListener("click", async (event) => {
  event.preventDefault();
  await syncNow().catch(() => {});
  location.href = `${API}/google`;
});

$("#password-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const field = $("#password-form").elements.password;
  if (field.value.length < methods.minPassword) { showMessage(accountInMsg, accountError("password")); return; }
  $("#password-send").disabled = true;
  try {
    const { ok, data } = await api("/password", { method: "POST", body: { password: field.value } });
    if (ok) {
      field.value = "";
      account.hasPassword = true;
      $("#account-password").open = false;
      updateAccount();
    }
    showMessage(accountInMsg, ok ? "Ihr Passwort ist gespeichert. Sie können sich jetzt auch mit E-Mail und Passwort anmelden." : accountError(data.error), ok);
  } catch {
    showMessage(accountInMsg, accountError("network"));
  }
  $("#password-send").disabled = false;
});

async function openAccountProject(id, button) {
  button.disabled = true;
  try {
    await syncNow().catch(() => {});
    const { ok } = await api("/account/open", { method: "POST", body: { id } });
    if (ok) {
      try { sessionStorage.removeItem(STORE); } catch { /* blocked */ }
      location.reload();
      return;
    }
    showMessage(accountInMsg, "Das Projekt konnte nicht geöffnet werden. Bitte laden Sie die Seite neu.");
  } catch {
    showMessage(accountInMsg, accountError("network"));
  }
  button.disabled = false;
}

$("#account-logout").addEventListener("click", async () => {
  try {
    await syncNow().catch(() => {});
    await api("/logout", { method: "POST", body: {} });
  } catch { /* signed out here anyway */ }
  try { sessionStorage.removeItem(STORE); } catch { /* blocked */ }
  location.reload();
});

/** The link from the e-mail (/website-studio#anmelden=<token>): signs in and opens the project. */
async function confirmLogin(token) {
  const { ok, data } = await api("/login/confirm", { method: "POST", body: { token } });
  if (!ok) return false;
  if (data.offer) offer = { ...offer, ...data.offer };
  if (data.methods) methods = { ...methods, ...data.methods };
  project = data.project || null;
  account = data.account || null;
  if (data.accountCreated && account) await window.ndTrackStudio?.("sign_up", { method: "email_link" }, true);
  return data.passwordCleared ? "cleared" : true;
}

/** A note left before a reload (signed in with a password, new account), or from the Google sign-in (#konto=…). */
function takeNote(hashNote) {
  let note = hashNote;
  try {
    note ||= sessionStorage.getItem(NOTE_KEY) || "";
    sessionStorage.removeItem(NOTE_KEY);
  } catch { /* blocked */ }
  return note;
}

function noteMessage(note) {
  if (note === "fehler") return "Die Anmeldung mit Google hat nicht geklappt. Bitte versuchen Sie es noch einmal oder melden Sie sich mit E-Mail an.";
  if (!account) return "";
  const where = project ? "Ihr Projekt ist geöffnet und gespeichert." : "Ihr erster Entwurf wird automatisch in Ihrem Konto gespeichert.";
  const others = account.projects.length - (project ? 1 : 0) > 0 ? " Weitere Projekte finden Sie unter „Meine Projekte“." : "";
  const how = note === "registered" ? `Ihr Konto ist erstellt: angemeldet als ${account.email}.`
    : note === "google" || note === "google-neu" ? `Sie sind mit Google angemeldet als ${account.email}.`
    : `Sie sind angemeldet als ${account.email}.`;
  return `${how} ${where}${others}`;
}

// ---------- keeping the work: in this tab and on the server ----------

function snapshot() {
  return { versions: versions.filter((version) => version.own).map(({ html, label }) => ({ html, label })), current: hasOwn() ? Math.max(current, 0) : 0, chat: chat.slice(-40), brief };
}

function save() {
  try {
    sessionStorage.setItem(STORE, JSON.stringify({
      ...snapshot(),
      plan: chosenPlan(),
      social: checkoutForm.elements.social.checked,
      channels: Array.from(channels.querySelectorAll("input:checked"), (field) => field.value),
    }));
  } catch { /* storage full or blocked: the studio still works */ }
  if (project && !moved) {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => { syncNow().catch(() => {}); }, SYNC_AFTER_MS);
  }
}

/** Sends the work to the server right away (before payment, handoff and leaving the page). */
async function syncNow() {
  clearTimeout(syncTimer);
  if (!project || moved) return false;
  const { ok } = await api("/project", { method: "PUT", body: { state: snapshot() } });
  return ok;
}

window.addEventListener("pagehide", () => {
  if (!project || !syncTimer || moved) return;
  clearTimeout(syncTimer);
  fetch(`${API}/project`, {
    method: "PUT", keepalive: true, credentials: "same-origin",
    headers: { ...projectHeader(), "Content-Type": "application/json" },
    body: JSON.stringify({ state: snapshot() }),
  }).catch(() => {});
});

async function loadProject(sessionId = "") {
  const { ok, data } = await api(`/project${sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : ""}`);
  if (!ok) return null;
  if (data.offer && typeof data.offer === "object") offer = { ...offer, ...data.offer };
  project = data.project || null;
  return project;
}

async function claimProject(token) {
  const { ok, data } = await api("/project/claim", { method: "POST", body: { token } });
  if (!ok) return false;
  if (data.offer) offer = { ...offer, ...data.offer };
  project = data.project;
  return true;
}

function studioUrlWithoutFlowParams() {
  const url = new URL(location.href);
  for (const name of ["checkout", "session_id", "projekt", "branche", "website", "anmelden", "veroeffentlichen"]) {
    url.searchParams.delete(name);
  }
  return url;
}

function showInvite(code, website) {
  const box = $("#v0-invite");
  const button = $("#v0-invite-activate");
  const message = $("#v0-invite-msg");
  box.hidden = false;
  button.addEventListener("click", async () => {
    if (busy) {
      message.textContent = "Warten Sie, bis die aktuelle Änderung abgeschlossen ist.";
      return;
    }
    button.disabled = true;
    message.textContent = "Einladung wird geprüft …";
    try {
      if (project && hasOwn()) await syncNow();
      const { ok, status } = await api("/invite", { method: "POST", body: { code } });
      if (!ok) {
        message.textContent = status === 404
          ? "Dieser Einladungslink ist ungültig, abgelaufen oder wurde bereits verwendet."
          : "Die Einladung konnte gerade nicht aktiviert werden. Bitte versuchen Sie es erneut.";
        button.disabled = status === 404;
        return;
      }

      // The response changed the project cookie. Do not copy the previous tab's draft to the new project.
      clearTimeout(syncTimer);
      syncTimer = 0;
      try { sessionStorage.removeItem(STORE); } catch { /* storage unavailable */ }
      const target = studioUrlWithoutFlowParams();
      target.hash = "";
      if (website) target.searchParams.set("website", website);
      history.replaceState(null, "", target.href);
      location.reload();
    } catch {
      message.textContent = "Die Einladung konnte gerade nicht aktiviert werden. Bitte versuchen Sie es erneut.";
      button.disabled = false;
    }
  });
}

function restore(state) {
  const own = Array.isArray(state?.versions)
    ? state.versions.filter((v) => typeof v?.html === "string" && v.html.length < 120_000).slice(-MAX_VERSIONS)
    : [];
  chat = Array.isArray(state?.chat) ? state.chat.filter((m) => (m?.role === "user" || m?.role === "studio") && typeof m.text === "string") : [];
  brief = typeof state?.brief === "string" ? state.brief : "";
  versions = own.map((version) => ({ html: sanitizeBody(version.html), label: String(version.label || "Entwurf").slice(0, 40), own: true }));
  return versions.length > 0;
}

async function start() {
  const params = new URLSearchParams(location.search);
  const pendingSession = history.state?.studioCheckoutSession || "";
  const back = params.get("checkout") || (pendingSession ? "success" : "");
  const sessionId = params.get("session_id") || pendingSession;
  const token = params.get("projekt") || "";
  const loginToken = (location.hash.match(/^#anmelden=([0-9a-f]{48})$/) || [])[1] || "";
  const inviteCode = (location.hash.match(/^#einladung=([0-9a-f]{48})$/) || [])[1] || "";
  const hashNote = (location.hash.match(/^#konto=(google|google-neu|fehler)$/) || [])[1] || "";
  // From a sector page (/website-fuer-…): a sample description of that sector goes into the input field.
  const sector = Object.hasOwn(SECTOR_IDEAS, params.get("branche") || "") ? SECTOR_IDEAS[params.get("branche")] : null;
  // From a link like /website-studio?website=www.firma.de: the address goes into the "Schon eine Website?" field.
  const website = (params.get("website") || "").slice(0, 300);
  // From the customer panel: sign in for it (?anmelden=kundenbereich), or hand over the changes (?veroeffentlichen=1).
  const toPanel = params.get("anmelden") === "kundenbereich";
  const publish = params.get("veroeffentlichen") === "1";
  if (!inviteCode && (back || sessionId || token || loginToken || hashNote || toPanel || publish || params.has("branche") || params.has("website"))) {
    const target = studioUrlWithoutFlowParams();
    if (loginToken || hashNote) target.hash = "";
    // Keep an unconfirmed checkout available on refresh without exposing its ID in the address bar.
    const state = back === "success" && /^cs_(test|live)_[A-Za-z0-9]{10,200}$/.test(sessionId)
      ? { studioCheckoutSession: sessionId } : null;
    history.replaceState(state, "", target.href);
  }
  const note = takeNote(hashNote);

  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem(STORE)); } catch { saved = null; }
  if (saved && PLAN_CENTS[saved.plan]) checkoutForm.elements.plan.value = saved.plan;
  if (saved?.social === true) checkoutForm.elements.social.checked = true;
  const checked = new Set(Array.isArray(saved?.channels) ? saved.channels : []);
  for (const field of channels.querySelectorAll("input")) field.checked = checked.has(field.value);

  let claimed = false;
  let signedIn = null; // true or false after a sign-in link
  try {
    if (loginToken) signedIn = await confirmLogin(loginToken);
    claimed = token ? await claimProject(token) : false;
    if (!claimed && !signedIn) await loadProject(back === "success" ? sessionId : "");
    if (!signedIn) await loadAccount();
  } catch { /* offline or the API is down: the studio still works in this tab */ }
  updateAccount();
  const after = takeAfter();
  if (note === "google-neu" && account?.google) await window.ndTrackStudio?.("sign_up", { method: "google" }, true);
  if (account && (toPanel || after?.next === "panel")) {
    location.replace("/kundenbereich");
    return;
  }

  // The server's copy wins (it is what was paid for and what other devices see); else this tab's.
  const fromServer = project?.state && restore(project.state);
  const fromTab = !fromServer && restore(saved);
  if (fromServer || fromTab) {
    const first = Number((fromServer ? project.state : saved)?.current) || 0;
    setVersion(Math.min(Math.max(first, 0), versions.length - 1));
    if (fromTab && project) save();
  } else {
    if (!chat.length) {
      chat.push({ role: "studio", text: sector
        ? `Hallo! Unten steht schon eine Beispiel-Beschreibung für ${sector.forLabel}. Ersetzen Sie Name, Ort und Angebot durch Ihre eigenen Angaben und klicken Sie auf „Erstellen“. Ich entwerfe daraus Ihre Website, und Sie verfeinern sie im Gespräch.`
        : "Hallo! Beschreiben Sie Ihr Unternehmen in ein paar Sätzen: Name, Ort, Angebot und gewünschter Stil. Ich entwerfe daraus Ihre Website, und Sie verfeinern sie im Gespräch. In der Vorschau sehen Sie ein Beispiel." });
    }
    if (sector && !input.value) input.value = sector.text;
    if (website) importForm.elements.url.value = website;
    try {
      const example = await (await fetch("/assets/website-studio/example-bakery.html?v=2")).text();
      versions = [{ html: sanitizeBody(example), label: "Beispiel", own: false }];
      setVersion(0);
    } catch {
      versions = [];
      updateShop();
    }
  }
  if (project) delete project.state;
  renderLog();
  renderChips();
  updateShop();
  if (inviteCode) showInvite(inviteCode, website);

  if (token && !claimed) addMessage("studio", "Dieser Projekt-Link ist ungültig oder abgelaufen. Prüfen Sie den Link oder schreiben Sie uns über „Hilfe“.");
  if (claimed) addMessage("studio", "Ihr Projekt ist geöffnet. Sie können hier weiterarbeiten.");
  if (signedIn === false) addMessage("studio", "Dieser Anmelde-Link ist abgelaufen oder wurde schon benutzt. Fordern Sie unter „Anmelden“ einen neuen an.");
  if (signedIn && account) addMessage("studio", noteMessage("link"));
  if (signedIn === "cleared") addMessage("studio", "Für diese Adresse war ein Passwort gespeichert, das nicht bestätigt war. Wir haben es aus Sicherheitsgründen entfernt; legen Sie unter „Meine Projekte“ ein neues fest.");
  if (note && noteMessage(note)) addMessage("studio", noteMessage(note));
  if (back === "cancel") addMessage("studio", "Die Zahlung wurde abgebrochen. Ihr Entwurf ist weiter gespeichert; Sie können jederzeit unter „Website fertigstellen“ fortfahren.");
  if (back === "success") await afterPayment(sessionId);
  else if (publish && project?.paid) openHandoff();
  else if (toPanel) {
    remember({ next: "panel" });
    accountPurpose = "panel";
    accountMode = "login";
    openAccount();
  } else if (account && after?.next === "checkout" && offer.paywall && !project?.paid) {
    // Signed in to order: back to the packages, as they were chosen.
    if (PLAN_CENTS[after.plan]) checkoutForm.elements.plan.value = after.plan;
    checkoutForm.elements.social.checked = after.social === true;
    const chosen = new Set(Array.isArray(after.channels) ? after.channels : []);
    for (const field of channels.querySelectorAll("input")) field.checked = chosen.has(field.value);
    openShop();
    showMessage(checkoutMsg, `Sie sind angemeldet als ${account.email}. Bestätigen Sie die beiden Punkte und klicken Sie auf „Zahlungspflichtig bestellen“.`, true);
  }
}

/** Back from Stripe: the webhook (or the session check) marks the project as paid, usually within seconds. */
async function afterPayment(sessionId) {
  for (let attempt = 0; !project?.paid && attempt < 8; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 2500));
    try { await loadProject(sessionId); } catch { /* try again */ }
    if (project) delete project.state;
  }
  updateShop();
  if (!project?.paid) {
    addMessage("studio", "Danke! Ihre Zahlung wird noch bestätigt. Laden Sie die Seite in einer Minute neu. Falls es länger dauert, schreiben Sie uns über „Hilfe“, wir kümmern uns sofort darum.");
    return;
  }
  if (history.state?.studioCheckoutSession === sessionId) history.replaceState(null, "", location.href);
  if (project.purchase) {
    trackStudioCheckout("purchase", project.plan, project.social, project.purchase.cents, project.purchase.transactionId);
  }
  const confirmation = " Eine Bestätigung mit allen Schritten haben wir Ihnen per E-Mail geschickt, die Rechnung kommt separat. Den Stand Ihrer Website sehen Sie jederzeit im Kundenbereich (unter „Meine Projekte“).";
  addMessage("studio", (project.plan === "service"
    ? "Vielen Dank für Ihre Bestellung! Schicken Sie uns jetzt Ihre Angaben, dann gestalten wir Ihre Website fertig."
    : `Vielen Dank für Ihre Bestellung! Das Studio ist freigeschaltet: Sie haben jetzt ${steps(freeLeft())} und sehen den HTML-Code. Wenn Ihre Website fertig ist, klicken Sie oben auf „Veröffentlichen lassen“.`) + confirmation);
  if (project.plan === "service") openHandoff();
}

$("#v0-new")?.addEventListener("click", async () => {
  if (hasOwn()) {
    const question = project?.paid
      ? "Neu beginnen? Ihr aktueller Entwurf wird verworfen. Ihr Paket bleibt erhalten."
      : "Neu beginnen? Ihr aktueller Entwurf wird verworfen. Bereits genutzte kostenlose KI-Schritte bleiben verbraucht.";
    if (!confirm(question)) return;
  }
  versions = [];
  chat = [];
  brief = "";
  current = -1;
  try { sessionStorage.removeItem(STORE); } catch { /* blocked */ }
  try { await syncNow(); } catch { /* the server copy stays; the tab starts fresh */ }
  location.reload();
});

// The site header on this page (the other service pages get this from landing-pages.js).
const menuToggle = $(".menu-toggle");
const primaryNav = $(".primary-nav");
const setMenu = (open) => {
  primaryNav?.classList.toggle("is-open", open);
  menuToggle?.setAttribute("aria-expanded", String(open));
  document.body.classList.toggle("menu-open", open);
};
menuToggle?.addEventListener("click", () => setMenu(!primaryNav?.classList.contains("is-open")));
primaryNav?.querySelectorAll("a").forEach((link) => link.addEventListener("click", () => setMenu(false)));
const year = document.getElementById("year");
if (year) year.textContent = String(new Date().getFullYear());
for (const link of document.querySelectorAll("[data-studio-start]")) {
  link.addEventListener("click", (event) => {
    event.preventDefault();
    $("#studio").scrollIntoView({ block: "start" });
    input.focus({ preventScroll: true });
  });
}

start();
