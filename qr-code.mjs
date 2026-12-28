// "QR-Code" in the Website-Studio and the Kundenbereich: turns a web address into a QR code for tables, menus, windows
// and business cards. Everything happens in the browser; no address is sent anywhere. Loaded on the first click.
import qrcode from "/qrcode-generator.mjs?v=1";

// Dark colours only: a phone needs a dark code on a white ground.
const COLORS = [["#000000", "Schwarz"], ["#16325c", "Blau"], ["#0b5d4f", "Grün"], ["#7a1f2b", "Weinrot"]];
const QUIET = 4; // the white border every QR code needs, in modules
const PNG_SIZE = 1600; // at least this many pixels wide, enough for a sharp A6 print
const FONT = "Arial, Helvetica, sans-serif";

/** What someone typed as a full web address, or "" when it is none. */
export function webAddress(text) {
  const typed = String(text || "").trim();
  if (!typed || /\s/.test(typed) || (typed.includes("://") && !/^https?:\/\//i.test(typed))) return "";
  try {
    const url = new URL(/^https?:\/\//i.test(typed) ? typed : `https://${typed}`);
    if (url.username || url.password || !/^[^.].*\.[a-z][a-z0-9-]+$/i.test(url.hostname)) return "";
    return url.href;
  } catch {
    return "";
  }
}

/** The code as rows of dark (true) and light modules. */
export function qrModules(address) {
  const code = qrcode(0, "M");
  code.addData(address, "Byte");
  code.make();
  const count = code.getModuleCount();
  return Array.from({ length: count }, (_, row) => Array.from({ length: count }, (_, column) => code.isDark(row, column)));
}

/** Sizes in modules: the code with its border, and one line of text below that always fits the width. */
function layout(modules, text) {
  const width = modules.length + 2 * QUIET;
  if (!text) return { width, height: width };
  const context = document.createElement("canvas").getContext("2d");
  context.font = `700 100px ${FONT}`;
  const wide = context.measureText(text).width / 100;
  const size = Math.min(width * .095, modules.length / wide);
  return { width, height: width + size * 1.2, size, textWidth: wide * size, baseline: width - 1 + size * .8 };
}

const escape = (text) => text.replace(/[&<>"]/g, (sign) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[sign]);
const round = (value) => Math.round(value * 1000) / 1000;

export function qrSvg(modules, text, color) {
  const { width, height, size, textWidth, baseline } = layout(modules, text);
  const path = modules.map((row, y) => row.map((dark, x) => (dark ? `M${x + QUIET} ${y + QUIET}h1v1h-1z` : "")).join("")).join("");
  const label = text ? `<text x="${width / 2}" y="${round(baseline)}" fill="${color}" font-family="${FONT}" font-weight="700" font-size="${round(size)}" text-anchor="middle" textLength="${round(textWidth)}" lengthAdjust="spacingAndGlyphs">${escape(text)}</text>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${round(height)}" width="${width * 20}" height="${round(height * 20)}">`
    + `<rect width="100%" height="100%" fill="#fff"/><path fill="${color}" shape-rendering="crispEdges" d="${path}"/>${label}</svg>`;
}

function qrPng(modules, text, color) {
  const { width, height, size, baseline } = layout(modules, text);
  const scale = Math.ceil(PNG_SIZE / width); // whole pixels per module keep the edges sharp
  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = Math.ceil(height * scale);
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = color;
  modules.forEach((row, y) => row.forEach((dark, x) => {
    if (dark) context.fillRect((x + QUIET) * scale, (y + QUIET) * scale, scale, scale);
  }));
  if (text) {
    context.font = `700 ${size * scale}px ${FONT}`;
    context.textAlign = "center";
    context.fillText(text, canvas.width / 2, baseline * scale);
  }
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("png"))), "image/png"));
}

const MARKUP = `
  <form class="qr-card" novalidate>
    <button type="button" class="qr-close" aria-label="Schließen">&times;</button>
    <h2 id="qr-title">QR-Code erstellen</h2>
    <p class="qr-intro">Für Tische, Speisekarten, Schaufenster oder Visitenkarten: Wer den Code mit dem Handy scannt, landet direkt auf Ihrer Website.</p>
    <div class="qr-grid">
      <div class="qr-fields">
        <label for="qr-address">Webadresse</label>
        <input id="qr-address" name="address" type="text" inputmode="url" autocomplete="url" autocapitalize="none" spellcheck="false" maxlength="300" placeholder="z. B. www.ihr-restaurant.de" aria-describedby="qr-hint qr-error">
        <p class="qr-hint" id="qr-hint">Auch eine einzelne Seite ist möglich, z. B. Ihre Speisekarte.</p>
        <p class="qr-error" id="qr-error" role="alert" hidden></p>
        <label for="qr-text">Text unter dem Code <small>(optional)</small></label>
        <input id="qr-text" name="text" type="text" autocomplete="off" maxlength="40" placeholder="z. B. Speisekarte ansehen">
        <fieldset class="qr-colors"><legend>Farbe</legend>${COLORS.map(([value, name], index) => `<label><input type="radio" name="color" value="${value}"${index ? "" : " checked"}><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="8" fill="${value}"/></svg>${name}</label>`).join("")}</fieldset>
      </div>
      <div class="qr-preview"><img alt="" hidden><p>Ihr QR-Code erscheint hier, sobald Sie eine Webadresse eingeben.</p></div>
    </div>
    <p class="qr-note">Die Adresse im Code lässt sich nach dem Druck nicht mehr ändern. Drucken Sie ihn erst, wenn Ihre Website unter dieser Adresse online ist, und scannen Sie ihn vorher einmal selbst.</p>
    <div class="qr-actions">
      <button type="submit" class="qr-primary" name="png">Als Bild herunterladen (PNG)</button>
      <button type="button" class="qr-secondary" name="svg">Für die Druckerei (SVG)</button>
    </div>
  </form>`;

const NOT_AN_ADDRESS = "Bitte geben Sie eine vollständige Webadresse ein, z. B. www.ihre-firma.de.";
let dialog;

function build() {
  dialog = document.createElement("dialog");
  dialog.className = "qr-dialog";
  dialog.setAttribute("aria-labelledby", "qr-title");
  dialog.innerHTML = MARKUP; // fixed text only; what people type is set as a value or escaped in qrSvg()
  document.body.append(dialog);

  const form = dialog.querySelector("form");
  const { address, text, color, png, svg } = form.elements;
  const error = dialog.querySelector(".qr-error");
  const image = dialog.querySelector("img");
  const empty = dialog.querySelector(".qr-preview p");

  const fail = (message) => {
    error.hidden = !message;
    error.textContent = message;
    address.setAttribute("aria-invalid", String(message === NOT_AN_ADDRESS));
  };
  const current = () => {
    const target = webAddress(address.value);
    return target && { target, modules: qrModules(target), text: text.value.trim(), color: color.value };
  };
  const draw = () => {
    const code = current();
    image.hidden = !code;
    empty.hidden = Boolean(code);
    if (!code) return;
    fail("");
    image.src = `data:image/svg+xml,${encodeURIComponent(qrSvg(code.modules, code.text, code.color))}`;
    image.alt = `QR-Code für ${code.target}`;
  };
  const download = async (type) => {
    const code = current();
    if (!code) {
      fail(NOT_AN_ADDRESS);
      address.focus();
      return;
    }
    try {
      const file = type === "png" ? await qrPng(code.modules, code.text, code.color)
        : new Blob([qrSvg(code.modules, code.text, code.color)], { type: "image/svg+xml" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(file);
      link.download = `qr-code-${new URL(code.target).hostname.replace(/^www\./, "")}.${type}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    } catch {
      fail("Das Bild konnte nicht erstellt werden. Bitte versuchen Sie es erneut.");
    }
  };

  form.addEventListener("input", draw);
  address.addEventListener("change", () => fail(address.value.trim() && !webAddress(address.value) ? NOT_AN_ADDRESS : ""));
  form.addEventListener("submit", (event) => { event.preventDefault(); download(png.name); });
  svg.addEventListener("click", () => download(svg.name));
  dialog.querySelector(".qr-close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
  dialog.redraw = draw;
}

/** Opens the dialog. `address` fills an empty field; with `replace` also one that already has an address. */
export function openQrCode({ address = "", replace = false } = {}) {
  if (!dialog) build();
  const field = dialog.querySelector("#qr-address");
  if (webAddress(address) && (replace || !field.value.trim())) field.value = address.trim();
  dialog.querySelector(".qr-error").hidden = true;
  dialog.redraw();
  if (!dialog.open) dialog.showModal();
  if (!field.value) field.focus();
}
