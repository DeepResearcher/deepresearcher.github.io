// Website-Studio (/website-studio, a page of its own): describe a business, watch the AI build the page, change it by
// chat or by clicking an element, switch versions, look at the code, then finish the website. Three AI steps are free;
// after that a package unlocks the studio, paid through Stripe: "Selbst gestalten" (39,90 €) or "Wir gestalten für Sie"
// (89,90 €), each with an optional "Social Media Start" subscription. The work is kept on the server for the visitor's
// cookie, so it survives the trip to Stripe and can be opened on other devices with the project link once paid.
// "Anmelden" (e-mail and password, Google, or a link by e-mail) saves the projects in an account, so they open on any
// device; the free steps stay without sign-in.
// Server: workers/contact-form/src/studio.js and studio-shop.js. Preview: /studio-frame (website-studio-frame.mjs).
import { describeElement, extractHtml, replaceElement, sanitizeBody } from "/website-studio-core.mjs?v=2";
import { createGuide } from "/website-studio-start.mjs?v=2";
import { SECTOR_IDEAS } from "/website-studio-branchen.mjs?v=1";

const STORE = "nd-website-studio-v2";
// What to do once signed in (kept in this tab over the reload or the trip to Google): {next: "checkout" | "panel", …}.
const AFTER = "nd-website-studio-after";
const API = "/api/website-studio";
const MAX_VERSIONS = 12;
// The Worker takes no larger element (MAX_PART_HTML, workers/contact-form/src/studio-html.js).
const MAX_PART_HTML = 12_000;
const PART_TOO_LARGE = "Dieser Bereich ist zu groß für eine einzelne Änderung. Wählen Sie bitte ein kleineres Element darin aus.";
const RENDER_EVERY_MS = 350;
const SYNC_AFTER_MS = 1500;
const PLAN_CENTS = { diy: 3990, service: 8990 };
const PLAN_NAMES = { diy: "Selbst gestalten (39,90 €)", service: "Wir gestalten für Sie (89,90 €)" };
const SOCIAL_FIRST_CENTS = 4990;
const SOCIAL_MONTH_CENTS = 2990;

const $ = (selector) => document.querySelector(selector);
const app = $("#v0-app");
// The studio is German; who came from the English site gets back to it.
try { if (localStorage.getItem("narli-language") === "en") $(".app-brand").href = "/en/"; } catch { /* blocked */ }
const log = $("#v0-log");
const form = $("#v0-edit");
const input = $("#v0-edit-input");
const send = $("#v0-edit-send");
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
  showMessage($("#edit-alert"), MOVED_TEXT);
  clearTimeout(syncTimer);
  addMessage("studio", MOVED_TEXT);
}

async function api(path, { method = "GET", body } = {}) {
  const response = await fetch(`${API}${path}`, {
    method,
    signal: AbortSignal.timeout?.(30000),
    headers: { ...projectHeader(), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 409 && data.error === "other_project") projectMoved();
  return { ok: response.ok, status: response.status, data };
}

// ---------- the preview frame ----------

const editor = $("#editor");
const canvas = $(".v0-canvas");
const mobile = () => matchMedia("(max-width: 900px)").matches;
const track = (name, data = {}) => window.ndTrackStudio?.(name, data);
let initialized = false;
let readyTracked = false;
let frameRevision = 0;
let frameTimeout;
let previewReady = false;
let previewMode = "";
let loginAfter = null;
let checkingOut = false;

function reportReady() {
  if (!initialized || readyTracked) return;
  track("studio_ready");
  if (guide.hasInvite()) track("studio_invite_view");
  readyTracked = true;
}

document.addEventListener("nd:analytics-enabled", () => {
  readyTracked = false;
  reportReady();
});

const guide = createGuide({
  api, track, importError: code => importError(code), importSummary, activate: activateInvite, editor: showEditor,
  create: text => generate(text, true),
  context: () => ({
    own: hasOwn(), ref: project?.ref || "", paid: Boolean(project?.paid),
    signedIn: Boolean(account), locked: isLocked(), left: freeLeft(),
  }),
});

function showEditor() {
  if (isLocked() && !hasOwn() && !busy) {
    guide.empty();
    updateShop();
    return;
  }
  $("#guide").hidden = true;
  editor.hidden = false;
  app.dataset.state = "editor";
  showPreview();
  updateShop();
  if (hasOwn() && !busy) setVersion(current);
  else if (!hasOwn() && !busy) {
    showMessage($("#edit-alert"), "Für dieses Projekt ist kein Entwurf verfügbar. Bitte melden Sie sich mit dem passenden Konto an oder öffnen Sie die Hilfe.");
    if (mobile()) focusEdit();
  }
}

function showPreview() {
  document.querySelector('[data-tab="preview"]').click();
  if (mobile()) canvas.scrollIntoView({ block: "start", behavior: "instant" });
}

function focusEdit() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  if (mobile()) $(".v0-chat").scrollIntoView({ block: "start", behavior: "instant" });
  if (!input.disabled && hasOwn()) input.focus();
}

$("#jump-preview").addEventListener("click", showPreview);
$("#jump-edit").addEventListener("click", focusEdit);
if (!canvas.requestFullscreen) $("#v0-full").hidden = true;

function waitForFrame() {
  clearTimeout(frameTimeout);
  if (!busy && !editor.hidden) {
    progressText.textContent = "Vorschau wird geladen …";
    progress.hidden = false;
  }
  $("#frame-error").hidden = true;
  frameTimeout = setTimeout(() => {
    if (editor.hidden || previewReady) return;
    progress.hidden = true;
    $("#frame-error").hidden = false;
    track("studio_generation_error", { reason: "preview" });
  }, 6500);
}

$("#retry-frame").addEventListener("click", () => {
  frameReady = false;
  waitForFrame();
  frame.src = "/studio-frame";
});

window.addEventListener("message", (event) => {
  if (event.origin !== location.origin || event.source !== frame.contentWindow) return;
  const message = event.data || {};
  if (message.type === "ready") {
    frameReady = true;
    if (pending) toFrame(pending);
    if (selectButton.getAttribute("aria-pressed") === "true") toFrame({ type: "select-mode", on: true });
  }
  if (message.type === "rendered" && message.revision === pending?.revision && message.revision && !previewReady) {
    clearTimeout(frameTimeout);
    previewReady = true;
    $("#frame-error").hidden = true;
    if (!busy) progress.hidden = true;
    if (previewMode) {
      track("studio_preview_visible", { mode: previewMode });
      addMessage("studio", doneText(previewMode));
      previewMode = "";
    }
    updateShop();
  }
  if (message.type === "select" && !busy && hasOwn() && previewReady && !isLocked() &&
      selectButton.getAttribute("aria-pressed") === "true" && Number.isInteger(message.index)) {
    if (String(message.html || "").length > MAX_PART_HTML) {
      clearSelection();
      showMessage($("#edit-alert"), PART_TOO_LARGE);
      if (mobile()) $("#edit-alert").scrollIntoView({ block: "center" });
      return;
    }
    showMessage($("#edit-alert"), "");
    selection = { index: message.index, label: message.label || describeElement("", ""), html: String(message.html || "") };
    showSelection();
    focusEdit();
  }
});

const toFrame = (message) => frame.contentWindow?.postMessage(message, location.origin);
frame.addEventListener("load", () => toFrame({ type: "ping" }));
toFrame({ type: "ping" });

const completeTags = (html) => html.slice(0, html.lastIndexOf(">") + 1);

function showInFrame(html, keepScroll = false, final = false) {
  previewReady = false;
  pending = { type: "render", html, keepScroll, revision: final ? ++frameRevision : 0 };
  if (final) waitForFrame();
  if (frameReady) toFrame(pending);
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
  chips.replaceChildren(...editIdeas.map(([label, text]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => {
      if (input.disabled) return;
      if (input.value.trim() && !confirm("Ihre Eingabe durch den Vorschlag ersetzen?")) return;
      input.value = text;
      input.focus();
    });
    return button;
  }));
  input.placeholder = selection ? "Was soll sich an diesem Element ändern?" : "Was soll sich ändern? Z. B. „Überschrift kürzen“";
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
  if (current !== index && !busy) previewMode = "";
  current = index;
  const version = versions[index];
  showInFrame(version.html, keepScroll, true);
  versionsSelect.replaceChildren(...versions.map((entry, position) => {
    const option = document.createElement("option");
    option.value = String(position);
    option.textContent = `v${position + 1} · ${entry.label}`;
    return option;
  }));
  versionsSelect.value = String(index);
  versionsSelect.disabled = busy || versions.length < 2;
  updateShop();
  renderChips();
}

function addVersion(html, label) {
  versions = versions.filter((version) => version.own);
  versions.push({ html, label, own: true });
  if (versions.length > MAX_VERSIONS) versions = versions.slice(-MAX_VERSIONS);
  setVersion(versions.length - 1, previewMode !== "create");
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

// "QR-Code": the dialog comes from qr-code.mjs on the first click. The address is a suggestion: the wished-for domain
// from the details form or the website whose content was taken over.
$("#v0-qr").addEventListener("click", async () => {
  try {
    const { openQrCode, webAddress } = await import("/qr-code.mjs?v=1");
    const address = [handoffForm.elements.domain.value, $("#v0-import-url").value].find(webAddress);
    openQrCode({ address });
  } catch {
    const message = "Der QR-Code konnte nicht geladen werden. Bitte prüfen Sie Ihre Verbindung und versuchen Sie es erneut.";
    if (editor.hidden) guide.notice(message);
    else showMessage($("#edit-alert"), message);
  }
});

// ---------- talking to the AI ----------

/** One quiet second try when the server says the first answer failed: it has given the step back by then. Not after a
 *  lost connection or a timeout, where the step may still be reserved. */
async function streamWithRetry(body, onText, onRetry) {
  try {
    return await stream(body, onText);
  } catch (error) {
    if (error.code !== "unavailable" || moved) throw error;
    onRetry();
    return stream(body, onText);
  }
}

async function stream(body, onText) {
  const response = await fetch(API, {
    method: "POST",
    signal: AbortSignal.timeout?.(180000),
    headers: { ...projectHeader(), "X-Studio-Stream": "v1", "Content-Type": "application/json" },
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
  if (response.headers.get("X-Studio-Stream") === "v1") {
    const marker = "\n<!--nd-studio:done-->";
    // No marker: the answer failed or was cut off, and the server has returned the step.
    if (!text.endsWith(marker)) throw Object.assign(new Error("unavailable"), { code: "unavailable" });
    text = text.slice(0, -marker.length);
  }
  onText(text, images);
  return { text, images };
}

/** Our photos only where the server says they fit (X-Studio-Images); any other <img> becomes a visible
 *  placeholder for the customer's own photo. `allowed` null (an older Worker): the page stays as it is. */
function keepImages(html, allowed) {
  if (!allowed || !html) return html;
  const doc = new DOMParser().parseFromString(`<!doctype html><body>${html}</body>`, "text/html");
  // The AI sometimes writes an address that is none ("https://[Ihre-Domain]/foto.jpg").
  const address = (img) => {
    try { return new URL(img.getAttribute("src") || "", location.origin); } catch { return null; }
  };
  const wrong = [...doc.body.querySelectorAll("img")].filter((img) => {
    const src = address(img);
    return !src || src.origin !== location.origin || !allowed.has(src.pathname);
  });
  for (const img of wrong) {
    // One of our photos in the wrong place: its alt text describes that photo, not the wanted one.
    const ours = address(img)?.pathname.startsWith("/assets/website-draft/");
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
  daily: "Das kostenlose KI-Kontingent für heute ist erreicht. Versuchen Sie es morgen wieder oder schreiben Sie uns über „Hilfe“.",
  rate: "Sie haben in kurzer Zeit viele Änderungen geschickt. Bitte warten Sie ein paar Minuten.",
  free_ip: "Von Ihrem Anschluss wurden heute schon viele kostenlose Entwürfe erstellt. Versuchen Sie es morgen wieder oder schreiben Sie uns über „Hilfe“.",
  locked: "Ihre kostenlosen KI-Schritte sind aufgebraucht. Ihr Entwurf bleibt gespeichert: Wählen Sie unter „Pakete ansehen“, wie es weitergeht.",
  paid_limit: "Sie haben alle KI-Schritte Ihres Pakets genutzt. Schreiben Sie uns über „Hilfe“, wir machen gern mit Ihnen weiter.",
  html: "Dieser Entwurf oder Bereich ist zu groß für diese Änderung. Wählen Sie bitte ein einzelnes Element aus oder schreiben Sie uns über „Hilfe“.",
  ai_disabled: "Die KI ist gerade nicht verfügbar. Schreiben Sie uns gern über „Hilfe“.",
}[error.code] || "Das hat nicht geklappt. Bitte versuchen Sie es noch einmal.");

function setBusy(on, text = "") {
  busy = on;
  send.disabled = on;
  input.disabled = on;
  versionsSelect.disabled = on || versions.length < 2;
  accountButton.disabled = on;
  send.textContent = on ? "Wird erstellt …" : "Ändern";
  for (const tab of document.querySelectorAll("[data-tab]")) tab.disabled = on && tab.dataset.tab === "code";
  const rendering = !on && !editor.hidden && hasOwn() && !previewReady;
  progress.hidden = !on && !rendering;
  progressText.textContent = rendering ? "Vorschau wird geladen …" : text;
  app.toggleAttribute("aria-busy", on);
  updateShop();
}

form.addEventListener("submit", event => {
  event.preventDefault();
  if (busy || !hasOwn() || !previewReady || isLocked()) return;
  const text = input.value.trim();
  if (text.length < 3) {
    showMessage($("#edit-alert"), "Bitte beschreiben Sie die Änderung mit mindestens drei Zeichen.");
    input.focus();
    return;
  }
  generate(text, false);
});

async function generate(text, creating) {
  if (busy || !initialized) return;
  if (moved) {
    if (creating) guide.retry(MOVED_TEXT);
    else showMessage($("#edit-alert"), MOVED_TEXT);
    return;
  }
  if (isLocked()) {
    showEditor();
    return;
  }
  const base = creating ? "" : versions[current].html;
  const part = !creating && selection;
  const mode = creating ? "create" : part ? "part" : "edit";
  const previous = { brief, chat: chat.slice() };
  const previousLeft = freeLeft();
  if (creating) {
    clearSelection();
    chat = [];
    brief = text;
    showInFrame("");
  } else input.value = "";
  showMessage($("#edit-alert"), "");
  clearTimeout(syncTimer);
  syncTimer = 0;
  setBusy(true, creating ? "Ihre Website entsteht …" : "Änderung wird umgesetzt …");
  showEditor();
  // Keep the new brief out of the stored previous version until the stream succeeds.
  chat.push({ role: "user", text: part ? `${part.label} → ${text}` : text });
  renderLog();
  track("studio_generation_start", { mode });
  let first = true;
  try {
    const { text: answer, images } = await streamWithRetry(
      creating ? { mode, brief: text }
        : part ? { mode, html: part.html, page: base, instruction: text }
        : { mode, html: base, instruction: text },
      (partial, allowed) => {
        const html = extractHtml(partial);
        if (!html) return;
        if (first) {
          first = false;
          track("studio_first_content", { mode });
        }
        if (part) {
          const page = replaceElement(base, part.index, html);
          if (page) showInFrame(keepImages(page, allowed), true);
        } else if (completeTags(html)) {
          showInFrame(keepImages(completeTags(html), allowed), !creating);
        }
      },
      () => {
        showInFrame(base, !creating);
        setBusy(true, "Einen Moment, wir versuchen es noch einmal …");
      },
    );
    const html = extractHtml(answer);
    const page = part ? replaceElement(base, part.index, html) : html;
    const clean = page ? keepImages(sanitizeBody(page), images) : "";
    if (clean.length < 40) throw Object.assign(new Error("empty"), { code: "empty" });
    if (creating) guide.reset();
    previewMode = mode;
    unsavedMode = mode;
    addVersion(clean, creating ? "Entwurf" : text.length > 34 ? text.slice(0, 33) + "…" : text);
    if (creating) {
      track("studio_draft_created");
      const missing = missingFacts(text, clean);
      if (missing.length) addMessage("studio", "Bitte prüfen Sie Ihre Angaben. Im Entwurf fehlt noch: " + missing.join(" und ") + ".");
    }
    clearSelection();
    if (selectButton.getAttribute("aria-pressed") === "true") {
      selectButton.setAttribute("aria-pressed", "false");
      toFrame({ type: "select-mode", on: false });
    }
    syncNow().catch(() => {});
  } catch (error) {
    brief = previous.brief;
    chat = previous.chat;
    renderLog();
    if (dirty && !moved) save();
    const reason = error.code || (error.name === "TimeoutError" ? "timeout" : "network");
    track("studio_generation_error", { mode, reason });
    if (reason === "other_project") projectMoved();
    if (reason === "locked") noteLeft("0");
    else if (!moved && project?.ref) {
      // The response header reserves one step. A rejected stream releases it on the server.
      if (Number.isFinite(previousLeft)) project.left = previousLeft;
      try {
        const { data } = await api("/project");
        if (data.project?.ref === project.ref) project.left = data.project.left;
      } catch { /* Retry against the server on the next step. */ }
    }
    const message = moved ? MOVED_TEXT : errorText(error);
    if (creating && !isLocked()) {
      if (hasOwn()) showInFrame(versions[current].html, true, true);
      guide.retry(message);
    } else {
      if (hasOwn()) setVersion(current, true);
      input.value = creating ? "" : text;
      showMessage($("#edit-alert"), message);
      if (mobile()) $("#edit-alert").scrollIntoView({ block: "center" });
    }
  } finally {
    setBusy(false);
    if (isLocked() && !hasOwn()) showEditor();
    else if (!editor.hidden && mobile() && $("#edit-alert").hidden) showPreview();
  }
}

// ---------- "Schon eine Website?": the facts of the current website as the description ----------

const importError = (code) => ({
  consent: "Bitte bestätigen Sie, dass Sie die Inhalte dieser Website verwenden dürfen.",
  url: "Bitte geben Sie eine Webadresse ein, z. B. www.ihre-firma.de.",
  rate: "Zu viele Versuche in kurzer Zeit. Bitte warten Sie ein paar Minuten.",
  blocked: "Diese Website lässt sich von uns nicht automatisch lesen. Wählen Sie „Angaben selbst eingeben“.",
  empty: "Auf dieser Website konnten wir kaum Text lesen (sie wird wohl erst im Browser aufgebaut). Wählen Sie „Angaben selbst eingeben“.",
  server: "Das Auslesen hat bei uns gerade nicht geklappt. Bitte versuchen Sie es in ein paar Minuten noch einmal oder wählen Sie „Angaben selbst eingeben“.",
  network: "Wir konnten unseren Server nicht erreichen. Prüfen Sie Ihre Internetverbindung und versuchen Sie es noch einmal.",
  not_html: "Unter dieser Adresse ist keine Website. Prüfen Sie die Adresse.",
}[code] || "Diese Website war nicht erreichbar. Prüfen Sie die Adresse oder wählen Sie „Angaben selbst eingeben“.");

function importSummary({ host, facts = {} }) {
  const got = [
    facts.name && "Name", (facts.street || facts.plz) && "Adresse", facts.phone && "Telefon", facts.email && "E-Mail",
    facts.hours && "Öffnungszeiten", facts.services?.length && "Leistungen",
  ].filter(Boolean);
  const lacking = [!facts.phone && "Telefon", !(facts.street || facts.plz) && "Adresse", !facts.hours && "Öffnungszeiten"].filter(Boolean);
  return `Ich habe ${host} gelesen${got.length ? ` und ${got.join(", ")} übernommen` : ""}. Fotos und Logo übernehme ich nicht. `
    + `Prüfen Sie die Beschreibung unten, ergänzen Sie ${lacking.length ? lacking.join(", ") + " und " : ""}Ihren Wunsch-Stil, und klicken Sie auf „Vorschau erstellen“.`;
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
  if (isLocked()) return "Das war Ihr letzter kostenloser KI-Schritt. Alle bisherigen Versionen finden Sie oben unter „Version“.";
  return mode === "create"
    ? "Änderungswünsche? Schreiben Sie mir oder wählen Sie ein Element in der Vorschau aus."
    : "Erledigt. Ältere Versionen finden Sie oben unter „Version“.";
}

input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.isComposing) {
    event.preventDefault();
    form.requestSubmit();
  }
  if (event.key === "Escape" && selection) clearSelection();
});

// ---------- free steps, lock and the project link ----------

function updateShop() {
  const paid = Boolean(project?.paid);
  const locked = isLocked();
  const working = !editor.hidden;
  const canEdit = hasOwn() && !busy && !locked && previewReady;
  const wasLocked = !lockBox.hidden;
  lockBox.hidden = !locked || busy || !previewReady;
  form.hidden = locked || !hasOwn();
  input.disabled = send.disabled = !canEdit;
  $("#v0-lock [data-open-account]").hidden = Boolean(account) || !hasOwn();
  $("#v0-new").hidden = !working || !canEdit;
  $(".app-link").hidden = !working;
  openPackage.hidden = !working || (!paid && (!hasOwn() || !previewReady));
  selectButton.disabled = !canEdit;
  $("#jump-edit").textContent = locked ? "Details ↓" : "Bearbeiten ↓";
  $("#jump-edit").disabled = busy || (!locked && !canEdit);
  $("#mobile-package").hidden = openPackage.hidden;
  for (const button of document.querySelectorAll("[data-open-package]")) button.disabled = busy;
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
  openPackage.textContent = !paid ? "Pakete ansehen"
    : project.handoffSent ? "Angaben ergänzen"
    : project.plan === "service" ? "Angaben senden"
    : "Veröffentlichen lassen";
  $("#mobile-package").textContent = openPackage.textContent;
  updatePlan();
  // The lock box takes room below the chat: keep the last message in view.
  if (!wasLocked && !lockBox.hidden) log.scrollTop = log.scrollHeight;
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
  if (busy || (!project?.paid && !hasOwn())) return;
  if (project?.paid) return openHandoff();
  if (!packageDialog.open) {
    showMessage(checkoutMsg, "");
    updatePlan();
    packageDialog.showModal();
    track("studio_packages_view", { plan: chosenPlan() });
  }
}

openPackage.addEventListener("click", openShop);
$("#package-help").addEventListener("click", () => {
  packageDialog.close();
  track("studio_help_open");
});
document.addEventListener("nd:chat-closed", event => {
  if (event.detail?.opener === $("#package-help") && !document.querySelector("dialog[open]")) {
    openShop();
    $("#package-help").focus();
  }
});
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
  consents.hidden = !pay || !account;
  $("#checkout-login").hidden = !pay || Boolean(account);
  planSecure.hidden = !pay || !account;
  checkoutButton.textContent = checkingOut ? "Weiter zur Zahlung …" : account ? "Zahlungspflichtig bestellen" : "Weiter zur Anmeldung";
  checkoutButton.hidden = !pay;
  checkoutButton.disabled = busy || checkingOut;
  for (const field of checkoutForm.querySelectorAll("input")) field.disabled = checkingOut;
  request.className = pay ? "link-button" : "primary";
  request.textContent = pay ? "Lieber ein individuelles Angebot anfragen" : "Unverbindlich anfragen";
  request.disabled = busy || checkingOut;
}

checkoutForm.addEventListener("change", event => {
  if (["plan", "social"].includes(event.target.name)) {
    checkoutForm.elements.terms.checked = checkoutForm.elements.start.checked = false;
  }
  showMessage(checkoutMsg, "");
  updatePlan();
  storeTab();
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
  if (!account) return signInToOrder();
  const fields = checkoutForm.elements;
  if (!fields.terms.checked || !fields.start.checked) {
    showMessage(checkoutMsg, checkoutError("consent"));
    (fields.terms.checked ? fields.start : fields.terms).focus();
    return;
  }
  showMessage(checkoutMsg, "");
  checkingOut = true;
  updatePlan();
  const plan = chosenPlan();
  const social = fields.social.checked;
  try {
    if (!await requireSave(checkoutMsg)) {
      track("studio_checkout_error", { reason: "save" });
      return;
    }
    if (!packageDialog.open) return;
    const { ok, data } = await api("/checkout", {
      method: "POST",
      body: { plan, social, terms: true, start: true },
    });
    if (ok && typeof data.url === "string" && /^https?:\/\//.test(data.url)) {
      storeTab();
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
      fields.terms.checked = fields.start.checked = false;
      signInToOrder();
      return;
    } else {
      track("studio_checkout_error", { reason: data.error || "unknown" });
      showMessage(checkoutMsg, checkoutError(data.error));
    }
  } catch {
    track("studio_checkout_error", { reason: "network" });
    showMessage(checkoutMsg, checkoutError("network"));
  } finally {
    checkingOut = false;
    updatePlan();
    if (packageDialog.open && !checkoutMsg.hidden) checkoutMsg.scrollIntoView({ block: "nearest" });
  }
});

/** Ordering needs an account: sign in (or make one) first, then the order goes on where it stopped. */
function signInToOrder() {
  track("studio_login_required", { plan: chosenPlan() });
  remember({
    next: "checkout",
    plan: chosenPlan(),
    social: checkoutForm.elements.social.checked,
    channels: Array.from(channels.querySelectorAll("input:checked"), (field) => field.value),
  });
  storeTab();
  packageDialog.close();
  accountPurpose = "order";
  accountMode = "register";
  openAccount();
}

function remember(after) {
  try { sessionStorage.setItem(AFTER, JSON.stringify(after)); } catch { /* blocked: the visitor clicks again after signing in */ }
}

/** `keep`: signing in failed; the next attempt still leads where the visitor wanted to go. */
function takeAfter(keep = false) {
  try {
    const after = JSON.parse(sessionStorage.getItem(AFTER) || "null");
    if (!keep) sessionStorage.removeItem(AFTER);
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
  const company = (versions[current]?.own ? versions[current].html.match(/<(?:header|nav)[\s\S]*?>\s*([^<\s][^<]{1,59})</i)?.[1] || "" : "").trim();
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
    if (!await requireSave(handoffMsg)) {
      handoffSend.disabled = false;
      handoffSend.textContent = "Angaben senden";
      return;
    }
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
    if (!await requireSave(accountMsg)) { accountSend.disabled = false; return; }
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
    if (!await requireSave(accountMsg)) { button.disabled = false; return; }
    let after;
    try { after = JSON.parse(sessionStorage.getItem(AFTER)); } catch { /* optional */ }
    const { ok, data } = await api("/login", { method: "POST", body: { email, after } });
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
  if (!await requireSave(accountMsg)) return;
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
    if (!await requireSave(accountInMsg)) { button.disabled = false; return; }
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
    if (!await requireSave(accountInMsg)) return;
    const { ok } = await api("/logout", { method: "POST", body: {} });
    if (!ok) throw new Error("logout");
  } catch {
    showMessage(accountInMsg, "Die Abmeldung ist fehlgeschlagen. Bitte prüfen Sie Ihre Verbindung und versuchen Sie es erneut.");
    return;
  }
  guide.reset();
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
  loginAfter = data.after || null;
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

let saving = Promise.resolve();
let dirty = false;
let saveRevision = 0;
let unsavedMode = "";
const saveFailure = "Die letzte Änderung konnte nicht gespeichert werden. Bitte prüfen Sie Ihre Verbindung und versuchen Sie es erneut.";

function storeTab() {
  try {
    sessionStorage.setItem(STORE, JSON.stringify({
      ...snapshot(), dirty, ref: project?.ref || "", plan: chosenPlan(),
      social: checkoutForm.elements.social.checked,
      channels: Array.from(channels.querySelectorAll("input:checked"), field => field.value),
    }));
  } catch { /* Server saving still works if browser storage is disabled. */ }
}

function save() {
  if (moved || !hasOwn()) return;
  dirty = true;
  saveRevision++;
  storeTab();
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, SYNC_AFTER_MS);
}

// Serialize writes so that a slow response cannot replace a newer draft or authorize its checkout.
function syncNow() {
  clearTimeout(syncTimer);
  syncTimer = 0;
  if (!hasOwn()) return Promise.resolve(!moved);
  if (moved) return Promise.resolve(false);
  if (!project?.ref) {
    $("#save-alert span").textContent = saveFailure;
    $("#save-alert").hidden = false;
    return Promise.resolve(false);
  }
  const revision = saveRevision;
  const state = snapshot();
  const ref = project.ref;
  saving = saving.then(async () => {
    if (moved || project?.ref !== ref) return false;
    try {
      const { ok, data } = await api("/project", { method: "PUT", body: { state } });
      if (!ok || !data.ok) throw new Error("save");
      if (project?.ref !== ref || revision !== saveRevision) return false;
      $("#save-alert").hidden = true;
      if (dirty) {
        dirty = false;
        storeTab();
        if (unsavedMode) track("studio_saved", { mode: unsavedMode });
        unsavedMode = "";
      }
      return true;
    } catch {
      if (ref === project?.ref && revision === saveRevision) {
        $("#save-alert span").textContent = moved ? MOVED_TEXT : saveFailure;
        $("#save-alert").hidden = false;
        $("#retry-save").hidden = moved;
        track("studio_save_error", { reason: moved ? "other_project" : "save" });
      }
      return false;
    }
  });
  return saving;
}

async function requireSave(box) {
  if (await syncNow()) return true;
  showMessage(box, moved ? MOVED_TEXT : saveFailure);
  return false;
}

$("#retry-save").addEventListener("click", async event => {
  const button = event.currentTarget;
  button.disabled = true;
  await syncNow();
  button.disabled = false;
});

window.addEventListener("pagehide", () => {
  if (!project || !dirty || !syncTimer || moved || busy) return;
  clearTimeout(syncTimer);
  syncTimer = 0;
  fetch(`${API}/project`, {
    method: "PUT", keepalive: true, credentials: "same-origin",
    headers: { ...projectHeader(), "Content-Type": "application/json" },
    body: JSON.stringify({ state: snapshot() }),
  }).catch(() => {});
});

async function loadProject(sessionId = "") {
  const { ok, data } = await api(`/project${sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : ""}`);
  if (!ok || !data.offer) throw new Error("project_unavailable");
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
  for (const name of ["path", "checkout", "session_id", "projekt", "branche", "website", "anmelden", "veroeffentlichen"]) {
    url.searchParams.delete(name);
  }
  return url;
}

async function activateInvite(code) {
  if (!await syncNow()) throw new Error(moved ? MOVED_TEXT : saveFailure);
  let result;
  try {
    result = await api("/invite", { method: "POST", body: { code } });
  } catch {
    throw new Error("Die Einladung konnte nicht aktiviert werden. Bitte prüfen Sie Ihre Verbindung.");
  }
  if (!result.ok || !result.data.project) {
    throw Object.assign(new Error(result.status === 404
      ? "Die Einladung ist ungültig, abgelaufen oder bereits verwendet. Sie können ohne Einladung fortfahren."
      : "Bitte versuchen Sie die Aktivierung in wenigen Minuten erneut."), { code: result.status === 404 ? "invalid" : "unavailable" });
  }
  const { project: next, offer: nextOffer } = result.data;
  if (nextOffer) offer = nextOffer;
  if (next.ref !== project?.ref) {
    clearSelection();
    clearTimeout(syncTimer);
    saveRevision++;
    dirty = false;
    unsavedMode = "";
    current = -1;
    versions = [];
    chat = [];
    brief = "";
    try { sessionStorage.removeItem(STORE); } catch { /* optional */ }
  }
  project = next;
  if (next.state && restore(next.state)) current = Math.min(next.state.current || 0, versions.length - 1);
  delete project.state;
  const target = studioUrlWithoutFlowParams();
  target.hash = "";
  history.replaceState(null, "", target.href);
  updateShop();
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
  const requested = params.get("path") || "";
  const sector = Object.hasOwn(SECTOR_IDEAS, params.get("branche") || "") ? SECTOR_IDEAS[params.get("branche")] : null;
  const website = (params.get("website") || "").slice(0, 300);
  const toPanel = params.get("anmelden") === "kundenbereich";
  const publish = params.get("veroeffentlichen") === "1";
  let claimed = false;
  let signedIn = null;
  try {
    if (loginToken) signedIn = await confirmLogin(loginToken);
    if (!signedIn && token) claimed = await claimProject(token);
    if (!claimed && !signedIn) {
      await Promise.all([loadProject(back === "success" ? sessionId : ""), loadAccount()]);
    } else if (claimed) await loadAccount();
  } catch {
    $("#guide-loading").hidden = true;
    $("#guide-error").hidden = false;
    return;
  }

  if (!inviteCode && (back || sessionId || token || loginToken || hashNote || toPanel || publish || sector || website || requested)) {
    const target = studioUrlWithoutFlowParams();
    if (loginToken || hashNote) target.hash = "";
    const state = back === "success" && /^cs_(test|live)_[A-Za-z0-9]{10,200}$/.test(sessionId)
      ? { studioCheckoutSession: sessionId } : null;
    history.replaceState(state, "", target.href);
  }
  const note = takeNote(hashNote);
  updateAccount();
  checkoutForm.elements.terms.checked = checkoutForm.elements.start.checked = false;
  const tabAfter = takeAfter(note === "fehler");
  const after = loginToken ? loginAfter : tabAfter;
  if (note === "google-neu" && account?.google) await window.ndTrackStudio?.("sign_up", { method: "google" }, true);
  if (account && (toPanel || after?.next === "panel")) {
    location.replace("/kundenbereich");
    return;
  }

  let saved;
  try { saved = JSON.parse(sessionStorage.getItem(STORE)); } catch { /* optional */ }
  if (saved && saved.ref !== project?.ref) saved = null;
  if (saved && Object.hasOwn(PLAN_CENTS, saved.plan)) checkoutForm.elements.plan.value = saved.plan;
  checkoutForm.elements.social.checked = saved?.social === true;
  const checked = new Set(Array.isArray(saved?.channels) ? saved.channels : []);
  for (const field of channels.querySelectorAll("input")) field.checked = checked.has(field.value);

  const state = saved?.dirty && !claimed && !loginToken ? saved : project?.state || saved;
  if (restore(state)) {
    current = Math.min(Math.max(Number(state.current) || 0, 0), versions.length - 1);
    if (state === saved && project && saved.dirty) save();
  }
  if (project) delete project.state;
  initialized = true;
  accountButton.disabled = false;
  renderLog();
  const newPath = Boolean(website || sector || ["new", "renew"].includes(requested));
  const resume = !newPath && !inviteCode && !signedIn && !claimed && !back && !publish && !after
    ? guide.savedDraft() : null;
  const returning = Boolean(back || publish || after?.next === "checkout");
  const shouldGuide = inviteCode || (!isLocked() && (!hasOwn() || (!returning && (newPath || resume))));
  if (shouldGuide) {
    guide.start({ code: inviteCode, website, sector, requested, saved: resume });
    updateShop();
  } else showEditor();
  reportReady();

  const tell = message => {
    if (editor.hidden) guide.notice(message);
    else addMessage("studio", message);
  };
  if (token && !claimed) tell("Dieser Projekt-Link ist ungültig oder abgelaufen. Prüfen Sie den Link oder schreiben Sie uns über „Hilfe“.");
  if (claimed) tell("Ihr Projekt ist geöffnet. Sie können hier weiterarbeiten.");
  if (signedIn === false) tell("Dieser Anmelde-Link ist abgelaufen oder wurde schon benutzt. Fordern Sie unter „Anmelden“ einen neuen an.");
  if (signedIn && account) tell(noteMessage("link"));
  if (signedIn === "cleared") tell("Für diese Adresse war ein noch nicht bestätigtes Passwort gespeichert. Legen Sie unter „Meine Projekte“ ein neues fest.");
  if (note && noteMessage(note)) tell(noteMessage(note));
  if (back === "cancel") tell("Die Zahlung wurde abgebrochen." + (hasOwn() ? " Ihr Entwurf bleibt erhalten." : ""));
  if (back === "success") await afterPayment(sessionId);
  else if (publish && project?.paid) openHandoff();
  else if (toPanel) {
    remember({ next: "panel" });
    accountPurpose = "panel";
    accountMode = "login";
    openAccount();
  } else if (account && after?.next === "checkout" && offer.paywall && !project?.paid && hasOwn()) {
    track("studio_login_return", { plan: after.plan });
    // Signed in to order: back to the packages, as they were chosen.
    if (PLAN_CENTS[after.plan]) checkoutForm.elements.plan.value = after.plan;
    checkoutForm.elements.social.checked = after.social === true;
    const chosen = new Set(Array.isArray(after.channels) ? after.channels : []);
    for (const field of channels.querySelectorAll("input")) field.checked = chosen.has(field.value);
    openShop();
    $(".plan-total").scrollIntoView({ block: "start" });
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
    const message = "Die Zahlung ist noch nicht bestätigt. Laden Sie die Seite in einer Minute neu. Falls es länger dauert, schreiben Sie uns über „Hilfe“.";
    if (editor.hidden) guide.notice(message);
    else addMessage("studio", message);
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

$("#v0-new").addEventListener("click", () => {
  if (busy || isLocked() || moved) return;
  clearSelection();
  guide.start();
  updateShop();
  window.scrollTo({ top: 0, behavior: "instant" });
});
$("#guide-retry").addEventListener("click", () => location.reload());

start();
