// Website-Studio (/website-studio, a page of its own): describe a business, watch the AI build the page, change it by
// chat or by clicking an element, switch versions, look at the code, request an offer for it.
// Server: workers/contact-form/src/studio.js. Preview: /studio-frame (website-studio-frame.mjs).
import { describeElement, extractHtml, replaceElement, sanitizeBody } from "/website-studio-core.mjs?v=1";

const STORE = "nd-website-studio-v2";
const MAX_VERSIONS = 12;
const RENDER_EVERY_MS = 350;

const $ = (selector) => document.querySelector(selector);
const app = $("#v0-app");
const log = $("#v0-log");
const form = $("#v0-form");
const input = $("#v0-input");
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
const request = $("#request");
const packageDialog = $("#package-dialog");
const openPackage = $("#open-package");
const requestHint = $("#request-hint");
const channels = $("#package-channels");
const packageOptions = new Map(Array.from(document.querySelectorAll('[name="package-option"]'), (field) => [field.value, field]));
const packageLabels = {
  setup: "Social-Media-Profile einrichten",
  management: "Laufende Social-Media-Betreuung",
  support: "Website-Betreuung und persönlicher Support",
};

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

// ---------- the preview frame ----------

frame.addEventListener("load", () => { frameReady = false; });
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

function showInFrame(html, keepScroll = false) {
  pending = { html, keepScroll };
  if (frameReady) toFrame({ type: "render", html, keepScroll });
}

// ---------- chat ----------

function addMessage(role, text, extra = "") {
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
  const own = versions.some((version) => version.own);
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
  codeText.textContent = version.html;
  versionsSelect.replaceChildren(...versions.map((entry, position) => {
    const option = document.createElement("option");
    option.value = String(position);
    option.textContent = `v${position + 1} · ${entry.label}`;
    return option;
  }));
  versionsSelect.value = String(index);
  versionsSelect.disabled = versions.length < 2;
  app.dataset.state = versions.some((entry) => entry.own) ? "own" : "start";
  updateRequest();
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
  const response = await fetch("/api/website-studio", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok || !response.body) {
    const error = await response.json().catch(() => ({}));
    throw Object.assign(new Error(error.error || "unavailable"), { code: error.error || "unavailable", status: response.status });
  }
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
      onText(text);
    }
  }
  text += decoder.decode();
  onText(text);
  return text;
}

const errorText = (error) => ({
  daily: "Das KI-Kontingent für heute ist erreicht. Morgen geht es weiter, oder schreiben Sie uns direkt über „Angebot anfragen“.",
  rate: "Sie haben in kurzer Zeit viele Änderungen geschickt. Bitte warten Sie ein paar Minuten.",
  ai_disabled: "Die KI ist gerade nicht verfügbar. Schreiben Sie uns gern direkt über „Angebot anfragen“.",
}[error.code] || "Das hat nicht geklappt. Bitte versuchen Sie es noch einmal.");

function setBusy(on, text = "") {
  busy = on;
  send.disabled = on;
  input.disabled = on;
  versionsSelect.disabled = on || versions.length < 2;
  progress.hidden = !on;
  progressText.textContent = text;
  app.toggleAttribute("aria-busy", on);
  updateRequest();
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = input.value.trim();
  if (busy || text.length < 3) return;
  const own = versions.some((version) => version.own);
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
    const answer = await stream(
      mode === "create" ? { mode, brief: text }
        : mode === "part" ? { mode, html: part.html, page: base, instruction: text }
        : { mode, html: base, instruction: text },
      (partial) => {
        const html = extractHtml(partial);
        if (!html) return;
        if (mode === "part") {
          const page = replaceElement(base, part.index, html);
          if (page) showInFrame(page, true);
        } else {
          showInFrame(html, mode !== "create");
        }
      },
    );
    const html = extractHtml(answer);
    const page = mode === "part" ? replaceElement(base, part.index, html) : html;
    const clean = page ? sanitizeBody(page) : "";
    if (clean.length < 40) throw Object.assign(new Error("empty"), { code: "empty" });
    addVersion(clean, mode === "create" ? "Erster Entwurf" : text.length > 34 ? `${text.slice(0, 33)}…` : text);
    addMessage("studio", mode === "create"
      ? "Ihr erster Entwurf ist fertig. Schreiben Sie mir, was sich ändern soll, oder klicken Sie auf „Element auswählen“ und dann auf einen Bereich der Seite."
      : "Erledigt. Ältere Versionen finden Sie oben unter „Version“.");
    if (part) clearSelection();
  } catch (error) {
    addMessage("studio", errorText(error));
    if (versions[current]) showInFrame(versions[current].html, true);
    if (!own) input.value = text;
  }
  setBusy(false);
  input.focus();
});

input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    form.requestSubmit();
  }
  if (event.key === "Escape" && selection) clearSelection();
});

// ---------- offer request ----------

function updateRequest() {
  const own = versions.some((version) => version.own);
  request.disabled = !own || busy;
  if (openPackage) openPackage.disabled = busy;
  requestHint.textContent = own
    ? "Ihr Entwurf und Ihre Auswahl werden in die unverbindliche Anfrage übernommen."
    : "Erstellen Sie oben zuerst Ihren Entwurf.";
}

function updateChannels() {
  channels.disabled = !packageOptions.get("setup").checked && !packageOptions.get("management").checked;
  channels.hidden = channels.disabled;
}
for (const field of packageOptions.values()) field.addEventListener("change", () => { updateChannels(); save(); });
channels.addEventListener("change", save);

request.addEventListener("click", async () => {
  if (request.disabled) return;
  request.disabled = true;
  const original = request.textContent;
  request.textContent = "Entwurf wird gespeichert …";
  let link = "";
  try {
    const response = await fetch("/api/website-studio/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ html: versions[current].html }),
    });
    if (response.ok) link = (await response.json()).link || "";
  } catch { /* the request still goes out, without the link */ }
  request.textContent = original;
  updateRequest();

  const options = ["Website mit eigener Domain und geschäftlicher E-Mail"];
  for (const [key, field] of packageOptions) if (field.checked) options.push(packageLabels[key]);
  const selectedChannels = Array.from(channels.querySelectorAll("input:checked"), (field) => field.value);
  const wishes = chat.filter((entry) => entry.role === "user").slice(1).map((entry) => `- ${entry.text}`);
  const message = [
    "Ich möchte ein unverbindliches Angebot für meine Website und mein Business-Paket erhalten.",
    "",
    `Meine Beschreibung: ${brief || chat.find((entry) => entry.role === "user")?.text || ""}`,
    "",
    link ? `Mein Entwurf aus dem Website-Studio: ${link}` : "Mein Entwurf aus dem Website-Studio konnte nicht gespeichert werden.",
    "",
    "Gewünschte Leistungen:",
    ...options.map((option) => `- ${option}`),
    ...(!channels.disabled ? [`Social-Media-Kanäle: ${selectedChannels.join(", ") || "Noch offen"}`] : []),
    ...(wishes.length ? ["", "Meine Änderungswünsche im Studio:", ...wishes] : []),
  ].join("\n").slice(0, 3900);
  const company = (versions[current].html.match(/<(?:header|nav)[\s\S]*?>([^<]{2,60})</i)?.[1] || "").trim();
  try {
    sessionStorage.setItem("nd-website-draft", JSON.stringify({ company, message, businessPackage: true }));
    packageDialog?.close();
    document.dispatchEvent(new CustomEvent("nd:website-draft-request"));
  } catch {
    const mail = new URL("mailto:info@narli-digital.de");
    mail.searchParams.set("subject", "Website-Studio: Angebot");
    mail.searchParams.set("body", message);
    location.assign(mail.href.replaceAll("+", "%20"));
  }
});

// ---------- keeping the work in this tab ----------

function save() {
  try {
    sessionStorage.setItem(STORE, JSON.stringify({
      versions: versions.filter((version) => version.own), current, chat: chat.slice(-40), brief,
      options: Array.from(packageOptions.values(), (field) => [field.value, field.checked]),
      channels: Array.from(channels.querySelectorAll("input:checked"), (field) => field.value),
    }));
  } catch { /* storage full or blocked: the studio still works */ }
}

async function start() {
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem(STORE)); } catch { saved = null; }
  const own = Array.isArray(saved?.versions) ? saved.versions.filter((v) => typeof v?.html === "string" && v.html.length < 120_000).slice(-MAX_VERSIONS) : [];
  chat = Array.isArray(saved?.chat) ? saved.chat.filter((m) => (m?.role === "user" || m?.role === "studio") && typeof m.text === "string") : [];
  brief = typeof saved?.brief === "string" ? saved.brief : "";
  for (const entry of Array.isArray(saved?.options) ? saved.options : []) {
    if (Array.isArray(entry) && packageOptions.has(entry[0])) packageOptions.get(entry[0]).checked = entry[1] === true;
  }
  const checked = new Set(Array.isArray(saved?.channels) ? saved.channels : []);
  for (const field of channels.querySelectorAll("input")) field.checked = checked.has(field.value);
  updateChannels();

  if (own.length) {
    versions = own.map((version) => ({ html: sanitizeBody(version.html), label: String(version.label || "Entwurf").slice(0, 40), own: true }));
    setVersion(Math.min(Math.max(Number(saved.current) || 0, 0), versions.length - 1));
  } else {
    if (!chat.length) chat.push({ role: "studio", text: "Hallo! Beschreiben Sie Ihr Unternehmen in ein paar Sätzen: Name, Ort, Angebot und gewünschter Stil. Ich entwerfe daraus Ihre Website, und Sie verfeinern sie im Gespräch. In der Vorschau sehen Sie ein Beispiel." });
    try {
      const example = await (await fetch("/assets/website-studio/example-bakery.html?v=2")).text();
      versions = [{ html: sanitizeBody(example), label: "Beispiel", own: false }];
      setVersion(0);
    } catch {
      versions = [];
      updateRequest();
    }
  }
  renderLog();
  renderChips();
}

// The package dialog and "Neu beginnen" in the top bar.
openPackage?.addEventListener("click", () => {
  updateRequest();
  packageDialog.showModal();
});
for (const button of document.querySelectorAll("[data-package-close]")) button.addEventListener("click", () => packageDialog.close());
packageDialog?.addEventListener("click", (event) => { if (event.target === packageDialog) packageDialog.close(); });
$("#v0-new")?.addEventListener("click", () => {
  if (versions.some((version) => version.own) && !confirm("Neu beginnen? Ihr aktueller Entwurf in diesem Tab wird verworfen.")) return;
  try { sessionStorage.removeItem(STORE); } catch { /* blocked */ }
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
