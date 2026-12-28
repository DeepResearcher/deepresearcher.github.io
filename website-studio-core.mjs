// Website-Studio: what the studio page (website-studio.mjs) and the preview frame
// (website-studio-frame.mjs) share, so both see a design the same way.

const BLOCKED = "script, iframe, frame, object, embed, noscript, template, link, meta, base, portal";
// A form stays visible in the design but can never send anything: it loses where to.
const SEND_ATTRIBUTES = ["action", "formaction"];
const URL_ATTRIBUTES = ["href", "src", "xlink:href", "poster"];

/**
 * The model's answer as plain body HTML: without a Markdown fence, without text before the first
 * tag and without <html>, <head> or <body> wrappers. Works on a half-written answer too.
 */
export function extractHtml(text) {
  let html = String(text || "");
  const fence = html.indexOf("```");
  if (fence !== -1) {
    html = html.slice(fence + 3).replace(/^[a-z]*\s*\n?/i, "");
    const end = html.indexOf("```");
    if (end !== -1) html = html.slice(0, end);
  }
  const first = html.indexOf("<");
  if (first > 0) html = html.slice(first);
  const body = html.match(/<body[^>]*>([\s\S]*?)(?:<\/body>|$)/i);
  if (body) html = body[1];
  return html.replace(/<\/?(?:html|head|body)\b[^>]*>/gi, "").replace(/<!doctype[^>]*>/gi, "").trim();
}

/** Removes everything that could run code, load other pages or send data. */
export function sanitizeBody(html, parser = new DOMParser()) {
  const doc = parser.parseFromString(`<!doctype html><body>${html}</body>`, "text/html");
  for (const node of doc.body.querySelectorAll(BLOCKED)) node.remove();
  for (const element of doc.body.querySelectorAll("*")) {
    for (const attribute of [...element.attributes]) {
      const name = attribute.name.toLowerCase();
      const value = attribute.value.trim().toLowerCase();
      if (name.startsWith("on") || name === "srcdoc" || name.startsWith("data-nd-") || SEND_ATTRIBUTES.includes(name)) element.removeAttribute(attribute.name);
      else if (URL_ATTRIBUTES.includes(name) && /^(?:javascript|vbscript|data:text\/html)/.test(value)) element.setAttribute(attribute.name, "#");
    }
  }
  return doc.body.innerHTML.trim();
}

/** Elements of a page in document order; their index is the id the frame and the studio share. */
export const elementsOf = (root) => [...root.querySelectorAll("*")];

/** Replaces the element with the given index by new HTML (the model's answer for one element). */
export function replaceElement(pageHtml, index, newHtml, parser = new DOMParser()) {
  const doc = parser.parseFromString(`<!doctype html><body>${pageHtml}</body>`, "text/html");
  const target = elementsOf(doc.body)[index];
  if (!target) return null;
  // Parsed where it will stand: inside <body> the parser would drop a lone <td> or <tr>.
  const range = doc.createRange();
  range.selectNode(target);
  const fragment = range.createContextualFragment(newHtml);
  const replacements = [...fragment.childNodes].filter((node) => node.nodeType === 1 || node.textContent.trim());
  if (!replacements.length) return null;
  target.replaceWith(...replacements);
  return doc.body.innerHTML.trim();
}

/** A short, readable label for a selected element, e.g. "Überschrift: Gutes Brot braucht Zeit". */
export function describeElement(tag, text) {
  const names = {
    h1: "Überschrift", h2: "Überschrift", h3: "Zwischenüberschrift", h4: "Zwischenüberschrift", p: "Text", a: "Link oder Button",
    button: "Button", img: "Bild", section: "Abschnitt", header: "Kopfzeile", footer: "Fußzeile", nav: "Navigation", ul: "Liste",
    li: "Listenpunkt", form: "Formular", div: "Bereich", span: "Text", figure: "Bild", article: "Karte",
  };
  const label = names[tag] || "Element";
  const snippet = String(text || "").replace(/\s+/g, " ").trim();
  return snippet ? `${label}: ${snippet.length > 48 ? `${snippet.slice(0, 47)}…` : snippet}` : label;
}
