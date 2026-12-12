// "Schon eine Website?" for the Website-Studio: reads a few public pages of the visitor's current website (home,
// Impressum, Kontakt, Leistungen, Über uns) and turns the business facts into a description for the studio's first
// AI step. The facts (name, address, phone, e-mail, hours) are copied from the pages, never guessed, and the visitor
// sees and can correct the description before anything is generated. Photos and logos are not taken over.
//   POST /api/website-studio/import {url, allowed: true} -> {host, facts, found, brief}

import { MAX_BRIEF } from "./studio.js";

const PAGE_BYTES = 1_500_000;
const PAGE_TIMEOUT_MS = 8000;
const MAX_REDIRECTS = 4;
const EXTRA_PAGES = {
  impressum: /impressum|imprint/i,
  kontakt: /kontakt|contact/i,
  leistungen: /leistung|angebot|service|behandlung|speisekarte|preise|produkte/i,
  ueber: /ueber-uns|uber-uns|%C3%BCber-uns|about|team|wir-ueber|philosophie/i,
};
const ASSET = /\.(css|js|mjs|json|png|jpe?g|gif|svg|webp|avif|ico|pdf|xml|zip|mp4|mp3|woff2?|ttf)(\?|$)/i;

/** The visitor's address as a URL we may fetch (http/https on the standard port, a public host name), or null. */
export function checkSiteUrl(raw) {
  let text = typeof raw === "string" ? raw.trim() : "";
  if (!text || text.length > 300 || /\s/.test(text)) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text}`;
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host.includes(".") || host.startsWith("[") || /^[\d.]+$/.test(host)) return null;
  if (/(^|\.)(localhost|local|internal|lan|home|intranet|test|example|invalid)$/.test(host)) return null;
  url.hash = "";
  return url;
}

const sameSite = (a, b) => a.replace(/^www\./, "") === b.replace(/^www\./, "");

/** One HTML page: follows up to 4 redirects itself (each hop checked), reads at most 1.5 MB. */
async function fetchPage(start, fetcher) {
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await fetcher(url.href, {
      redirect: "manual",
      headers: { "User-Agent": "Mozilla/5.0 (compatible; NARLI-DIGITAL-Website-Studio; +https://www.narli-digital.de/website-studio)", Accept: "text/html" },
      signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
    });
    if (response.status >= 300 && response.status < 400) {
      const next = checkSiteUrl(new URL(response.headers.get("Location") || "", url).href);
      if (!next) return { error: "unreachable" };
      url = next;
      continue;
    }
    if ([401, 403, 429, 503].includes(response.status)) return { error: "blocked", status: response.status };
    if (!response.ok) return { error: "unreachable", status: response.status };
    if (!/text\/html|application\/xhtml/i.test(response.headers.get("Content-Type") || "")) return { error: "not_html" };
    return { url, html: await readLimited(response) };
  }
  return { error: "unreachable" };
}

async function readLimited(response) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let html = "";
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    html += decoder.decode(value, { stream: true });
    if (bytes >= PAGE_BYTES) {
      await reader.cancel().catch(() => {});
      break;
    }
  }
  return html;
}

// ---------- reading the pages ----------

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß", ndash: "–", mdash: "—", euro: "€", copy: "©", shy: "", bdquo: "„", ldquo: "“", rdquo: "”", eacute: "é" };
export const decode = (text) => text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, code) => {
  if (code[0] === "#") {
    const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : "";
  }
  return Object.hasOwn(ENTITIES, code) ? ENTITIES[code] : all;
});

/** The visible text of a page, one line per block. */
export function pageText(html) {
  return decode(String(html)
    .replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr|section|article|header|footer|address|dd|dt)>/gi, "\n")
    .replace(/<[^>]+>/g, " "))
    .split("\n").map((line) => line.replace(/[ \t ]+/g, " ").trim()).filter(Boolean).join("\n");
}

const inline = (html) => decode(String(html).replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const meta = (html, name) => {
  const tag = String(html).match(new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]*>`, "i"))?.[0] || "";
  return decode(tag.match(/content=["']([^"']*)["']/i)?.[1] || "").trim();
};

function jsonLd(html) {
  const found = [];
  for (const m of String(html).matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const walk = (v) => {
        if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === "object") { found.push(v); if (v["@graph"]) walk(v["@graph"]); }
      };
      walk(JSON.parse(m[1]));
    } catch { /* broken JSON-LD: ignore */ }
  }
  return found.find((o) => o.telephone || o.address || /business|organization|store|restaurant|service|practice|salon|shop/i.test(String(o["@type"])) ) || null;
}

/** Links on the page to the same site, without assets and anchors. */
export function siteLinks(html, base) {
  const out = [];
  for (const m of String(html).matchAll(/<a\b[^>]*href=["']([^"'#]+)[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let url;
    try { url = new URL(decode(m[1]), base); } catch { continue; }
    if (!["http:", "https:"].includes(url.protocol) || !sameSite(url.hostname, base.hostname) || ASSET.test(url.pathname)) continue;
    url.hash = "";
    out.push({ url, label: inline(m[2]).slice(0, 60) });
  }
  return out;
}

const normPhone = (raw) => {
  const p = decode(String(raw)).replace(/[^\d+]/g, "").replace(/^00/, "+");
  return p.replace(/\D/g, "").length >= 6 && p.replace(/\D/g, "").length <= 15 ? p : "";
};
// "+4915565931877" (a bare tel: link) reads better as "+49 15565931877"; written numbers stay as they are.
const prettyPhone = (raw) => decode(String(raw)).replace(/^tel:/i, "").replace(/\s+/g, " ").trim().replace(/^\+49(?=[1-9]\d{5,}$)/, "+49 ");
const GENERIC_TITLE = /^(startseite|home|willkommen|herzlich willkommen|index|homepage|start)$/i;
const NOT_A_SERVICE = /^(unsere?|wir|ihre?|dein|deine|mein|meine|preise?)\b|anrufen|schreiben|kontakt|impressum|datenschutz|cookie|navigation|men(u|ü)|über uns|ueber uns|anfahrt|öffnungszeit|newsletter|folgen|social|willkommen|aktuelles|news|blog|bewertung|login|warenkorb|suche|copyright|rechtliches|agb|sitemap|haftung|urheber|streitschlichtung|angaben gemäß|verantwortlich|so finden sie|rufen sie|schreiben sie|termin/i;
const DAY = "(?:Mo|Di|Mi|Do|Fr|Sa|So)(?:ntag|nstag|ttwoch|nnerstag|eitag|mstag|nnabend|nntag)?\\.?";

/** The business facts of the pages ({kind, url, html}); every value as found, empty when not found. */
export function extractFacts(pages) {
  const by = (kind) => pages.filter((p) => p.kind === kind);
  const contactPages = [...by("impressum"), ...by("kontakt"), ...by("home")];
  const home = by("home")[0] || pages[0];
  const facts = { name: "", street: "", plz: "", city: "", phone: "", email: "", hours: "", services: [], about: "" };
  const source = {};
  const set = (key, value, page) => { if (value && !facts[key]) { facts[key] = value; source[key] = page.kind; } };
  const names = []; // candidates for the name, best first: {value, kind}

  // Structured data first: it is what the business itself declared.
  for (const page of pages) {
    const ld = jsonLd(page.html);
    if (!ld) continue;
    const address = Array.isArray(ld.address) ? ld.address[0] : ld.address;
    if (typeof ld.name === "string") {
      for (const part of decode(ld.name).split(/\s+[|–—]\s+/).map((x) => x.trim())) if (part.length >= 2 && part.length <= 80) names.push({ value: part, kind: page.kind });
    }
    if (address && typeof address === "object") {
      set("street", String(address.streetAddress || "").trim().slice(0, 80), page);
      set("plz", String(address.postalCode || "").trim().slice(0, 10), page);
      set("city", String(address.addressLocality || "").trim().slice(0, 60), page);
    }
    set("phone", typeof ld.telephone === "string" && normPhone(ld.telephone) ? prettyPhone(ld.telephone) : "", page);
    set("email", typeof ld.email === "string" ? ld.email.replace(/^mailto:/i, "").trim().slice(0, 120) : "", page);
    const hours = Array.isArray(ld.openingHours) ? ld.openingHours.join(", ") : typeof ld.openingHours === "string" ? ld.openingHours : "";
    set("hours", hours.slice(0, 160), page);
  }

  for (const page of contactPages) {
    // A tel: link; its visible text when that is the number too (it is written the way the business writes it).
    const link = String(page.html).match(/<a\b[^>]*href=["']tel:([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
    if (link && normPhone(link[1])) {
      const shown = inline(link[2]).replace(/^[^\d+(]+/, "");
      const national = (p) => p.replace(/^\+49/, "0");
      set("phone", normPhone(shown) && national(normPhone(shown)) === national(normPhone(link[1])) ? shown : prettyPhone(decodeURIComponent(link[1])), page);
    }
    const mail = String(page.html).match(/href=["']mailto:([^"'?]+)/i)?.[1];
    if (mail && /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(decode(mail))) set("email", decode(mail).trim(), page);
  }
  let impressumName = null;
  for (const page of contactPages) {
    const text = pageText(page.html);
    const tel = text.match(/(?:Tel(?:efon)?|Fon|Telefonnummer|Mobil|Handy)\.?\s*(?:Nr\.?)?\s*:?\s*(\+?\(?\d[\d\s/().-]{5,22}\d)/i)?.[1];
    if (tel && normPhone(tel)) set("phone", tel.trim(), page);
    const mail = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/)?.[0];
    set("email", mail || "", page);
    if (!facts.plz) {
      const lines = text.split("\n");
      for (let i = 0; i < lines.length && !facts.plz; i += 1) {
        const m = lines[i].match(/(?:^|[\s,])(\d{5})\s+([A-ZÄÖÜ][\wäöüßÄÖÜ.-]+(?:\s(?:an der|am|im|bei|\/)?\s?[A-ZÄÖÜ(][\wäöüßÄÖÜ.)-]+)?)/);
        if (!m || /^(?:Tel|Fax)/i.test(lines[i])) continue;
        const before = lines[i].slice(0, m.index).replace(/[,\s]+$/, "");
        const street = /\d+\s*[a-zA-Z]?(?:\s*[-–]\s*\d+)?$/.test(before) ? before : /\d+\s*[a-zA-Z]?$/.test(lines[i - 1] || "") ? lines[i - 1] : "";
        set("plz", m[1], page);
        set("city", m[2].trim().replace(/[.,]$/, ""), page);
        set("street", street.replace(/^.*?:\s*/, "").slice(0, 80), page);
        // In the Impressum the line above the address is the business (or its owner, which is its legal name).
        const above = lines[i - (street && street === lines[i - 1] ? 2 : 1)] || "";
        if (page.kind === "impressum" && above.length >= 2 && above.length <= 80 && !/stra(ß|ss)e|str\.|tel|fax|@|\d{3}|gem(ä|ae)ß|impressum|angaben|anbieter|:$/i.test(above)) {
          impressumName = { value: above.replace(/^(Inhaber(in)?|Firma|Name|Betreiber(in)?)\s*:\s*/i, "").trim(), kind: page.kind };
        }
      }
    }
  }
  // Opening hours: the lines after "Öffnungszeiten" (or "Sprechzeiten") that name days and times.
  for (const page of [...by("home"), ...by("kontakt"), ...by("ueber"), ...by("leistungen")]) {
    if (facts.hours) break;
    const text = pageText(page.html);
    const at = text.search(/Öffnungszeiten|Oeffnungszeiten|Sprechzeiten|Geschäftszeiten/i);
    if (at < 0) continue;
    // "Mo – Fr:" and "08:00 – 18:00 Uhr" are often two lines: join a day line with the time line after it.
    const raw = text.slice(at).split("\n").slice(1, 16);
    const day = new RegExp(DAY), time = /\d{1,2}([:.]\d{2})?\s*(Uhr|[-–])/;
    const joined = [];
    for (let i = 0; i < raw.length; i += 1) {
      if (day.test(raw[i]) && !time.test(raw[i]) && raw[i + 1] && time.test(raw[i + 1]) && !day.test(raw[i + 1])) { joined.push(`${raw[i]} ${raw[i + 1]}`); i += 1; }
      else joined.push(raw[i]);
    }
    const lines = joined
      .filter((line) => (day.test(line) && time.test(line)) || (day.test(line) && /geschlossen|nach Vereinbarung/i.test(line)))
      .slice(0, 5).map((line) => line.slice(0, 70));
    set("hours", lines.join("; "), page);
  }

  // Name: structured data, the site name, the parts of the title, the Impressum's address block (often the legal
  // or the owner's name). The first that shares a word with the domain wins (titles like "Friseur Cottbus" are SEO,
  // not the name); else the first at all.
  if (home) {
    for (const part of meta(home.html, "og:site_name").split(/\s+[|–—]\s+/).map((x) => x.trim())) {
      if (part.length >= 2 && part.length <= 80) names.push({ value: part, kind: "home" });
    }
    const title = inline(String(home.html).match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "");
    for (const part of title.split(/\s+[|–—:-]\s+/).map((x) => x.trim())) {
      if (part.length >= 2 && part.length <= 60 && !GENERIC_TITLE.test(part)) names.push({ value: part, kind: "home" });
    }
  }
  if (impressumName) names.push(impressumName);
  const domain = String(home?.url?.hostname || "").replace(/^www\./, "").split(".")[0].replace(/[^a-z0-9äöü]/gi, "").toLowerCase();
  const fold = (x) => x.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss");
  const sharesDomain = (value) => fold(value).split(/[^a-z0-9]+/).some((w) => w.length >= 3 && (domain.includes(w) || fold(domain).includes(w)));
  const chosen = names.find((n) => sharesDomain(n.value)) || names[0];
  if (chosen) set("name", chosen.value, { kind: chosen.kind });

  // Services: the headings of the services page, else of the home page.
  const headings = (page) => [...String(page.html).matchAll(/<h[2-4][^>]*>([\s\S]*?)<\/h[2-4]>/gi)].map((m) => inline(m[1]));
  for (const page of [...by("leistungen"), ...by("home")]) {
    for (const h of headings(page)) {
      if (facts.services.length >= 8) break;
      if (h.length < 3 || h.length > 60 || /[.!?…]$/.test(h) || /["{}+=<>]/.test(h) || (h.match(/\d/g) || []).length > 4 || NOT_A_SERVICE.test(h) || facts.services.some((s) => s.toLowerCase() === h.toLowerCase())) continue;
      if (facts.name && h.toLowerCase() === facts.name.toLowerCase()) continue;
      facts.services.push(h);
    }
    if (facts.services.length >= 3) break;
  }
  if (facts.services.length) source.services = by("leistungen").length ? "leistungen" : "home";

  // About: the description of the home page, else its first real paragraph.
  const description = meta(home?.html, "description");
  const paragraph = [...String(home?.html || "").matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => inline(m[1])).find((p) => p.length >= 80 && !/cookie|datenschutz|javascript/i.test(p)) || "";
  set("about", (description.length >= 40 ? description : paragraph).slice(0, 350), home || {});
  return { facts, source };
}

/** The studio description made of the facts (at most MAX_BRIEF characters). */
export function briefFromFacts(facts, host) {
  const address = [facts.street, [facts.plz, facts.city].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const lines = [
    `Neugestaltung der bestehenden Website ${host}. Übernimm die folgenden Angaben unverändert.`,
    facts.name && `Unternehmen: ${facts.name}`,
    address && `Adresse: ${address}`,
    facts.phone && `Telefon: ${facts.phone}`,
    facts.email && `E-Mail: ${facts.email}`,
    facts.hours && `Öffnungszeiten: ${facts.hours}`,
    facts.services.length && `Leistungen: ${facts.services.join(", ")}`,
    facts.about && `Über uns: ${facts.about}`,
    "Stil: modern, klar und vertrauenswürdig.",
  ].filter(Boolean);
  let brief = lines.join("\n");
  if (brief.length > MAX_BRIEF) {
    const about = lines.find((l) => l.startsWith("Über uns: "));
    const room = Math.max(0, (about?.length || 0) - (brief.length - MAX_BRIEF) - 1);
    brief = lines.map((l) => (l === about ? `${l.slice(0, room)}…` : l)).join("\n").slice(0, MAX_BRIEF);
  }
  return brief;
}

/**
 * Reads the site: the home page, then up to four linked pages (Impressum, Kontakt, Leistungen, Über uns; the
 * Impressum also at /impressum when it is not linked). Returns {host, pages, facts, source, brief} or {error}.
 */
export async function readSite(start, { fetcher = globalThis.fetch } = {}) {
  let home;
  try {
    home = await fetchPage(start, fetcher);
  } catch {
    return { error: "unreachable" };
  }
  if (home.error) return { error: home.error };
  const host = home.url.hostname.replace(/^www\./, "");
  const links = siteLinks(home.html, home.url);
  const wanted = Object.entries(EXTRA_PAGES).map(([kind, re]) => {
    const link = links.find((l) => re.test(l.url.pathname) || re.test(l.label));
    if (link) return { kind, url: link.url };
    return kind === "impressum" ? { kind, url: new URL("/impressum", home.url) } : null;
  }).filter(Boolean).filter((w, i, all) => w.url.href !== home.url.href && all.findIndex((x) => x.url.href === w.url.href) === i);
  const extra = await Promise.all(wanted.map(async (w) => {
    try {
      const page = await fetchPage(w.url, fetcher);
      return page.error ? null : { kind: w.kind, url: page.url, html: page.html };
    } catch {
      return null;
    }
  }));
  const pages = [{ kind: "home", url: home.url, html: home.html }, ...extra.filter(Boolean)];
  const { facts, source } = extractFacts(pages);
  const words = pages.reduce((n, p) => n + pageText(p.html).split(/\s+/).length, 0);
  const known = ["name", "phone", "email", "plz"].filter((k) => facts[k]).length;
  if (words < 60 && known < 2) return { error: "empty" };
  return { host, pages: pages.map((p) => ({ kind: p.kind, path: p.url.pathname })), facts, source, brief: briefFromFacts(facts, host) };
}
