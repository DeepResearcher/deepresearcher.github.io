import { test } from "node:test";
import assert from "node:assert/strict";
import { handleStudio } from "../src/studio.js";
import { briefFromFacts, checkSiteUrl, decode, extractFacts, pageText, readSite, siteLinks } from "../src/studio-import.js";
import { fakeDesk } from "./fake-desk.mjs";

const origin = "https://www.narli-digital.de";

const HOME = `<!doctype html><html><head><title>Startseite | Elektro Krause – Ihr Elektriker in Cottbus</title>
<meta name="description" content="Elektro Krause ist Ihr Meisterbetrieb für Elektroinstallation, Photovoltaik und Wallboxen in Cottbus und Umgebung.">
<script>var x = "<h2>nicht das</h2>";</script></head><body>
<nav><a href="/">Home</a><a href="/leistungen/">Leistungen</a><a href="kontakt.html">Kontakt</a><a href="/impressum">Impressum</a>
<a href="https://facebook.com/x">Facebook</a><a href="/bild.jpg">Bild</a><a href="#top">Nach oben</a></nav>
<h1>Strom, auf den Sie sich verlassen</h1>
<h2>Unsere Leistungen</h2><h3>Elektroinstallation</h3><h3>Photovoltaik &amp; Speicher</h3><h3>Wallbox</h3><h3>Rufen Sie uns an!</h3>
<h2>Öffnungszeiten</h2><p>Mo – Fr:<br>07:00 – 16:00 Uhr</p><p>Sa: nach Vereinbarung</p>
<h2>Kontakt</h2><p>Telefon: <a href="tel:+4935512345">0355 12345</a></p></body></html>`;
const IMPRESSUM = `<html><body><h1>Impressum</h1><p>Angaben gemäß § 5 DDG</p>
<p>Elektro Krause GmbH<br>Bahnhofstraße 12<br>03046 Cottbus</p><p>Tel.: 0355 12345<br>E-Mail: <a href="mailto:info@elektro-krause.de">info@elektro-krause.de</a></p>
<h2>Haftung für Links</h2></body></html>`;
const LEISTUNGEN = `<html><body><h2>Elektroinstallation</h2><h2>Photovoltaik &amp; Speicher</h2><h2>E-Mobilität</h2><h2>Smart Home</h2><h2>Preise 2026</h2></body></html>`;

const page = (html, status = 200, type = "text/html; charset=utf-8", headers = {}) => new Response(html, { status, headers: { "Content-Type": type, ...headers } });

function fakeSite(routes) {
  const asked = [];
  const fetcher = async (url) => {
    asked.push(url);
    const route = routes[url];
    if (typeof route === "function") return route();
    return route ? page(route) : page("Not found", 404);
  };
  return { fetcher, asked };
}

test("checks the address: public http(s) hosts only, https added", () => {
  assert.equal(checkSiteUrl("elektro-krause.de").href, "https://elektro-krause.de/");
  assert.equal(checkSiteUrl("  http://www.elektro-krause.de/start#x ").href, "http://www.elektro-krause.de/start");
  for (const bad of ["", "localhost", "http://localhost:8787", "http://127.0.0.1", "http://10.0.0.1/", "http://[::1]/", "ftp://x.de", "https://user:pw@x.de",
    "https://x.de:8443", "https://router.local", "https://intranet", "javascript:alert(1)", "https://a b.de", "x".repeat(400)]) {
    assert.equal(checkSiteUrl(bad), null, bad);
  }
});

test("text, entities and same-site links of a page", () => {
  assert.equal(decode("Stra&szlig;e &amp; Gr&#252;n&#x21;"), "Straße & Grün!");
  assert.equal(pageText("<p>Eins<br>Zwei</p><script>x()</script><div>Drei</div>"), "Eins\nZwei\nDrei");
  const links = siteLinks(HOME, new URL("https://www.elektro-krause.de/")).map((l) => l.url.href);
  assert.ok(links.includes("https://www.elektro-krause.de/leistungen/"));
  assert.ok(links.includes("https://www.elektro-krause.de/kontakt.html"));
  assert.equal(links.some((l) => l.includes("facebook") || l.endsWith(".jpg")), false);
});

test("facts come from the pages: name, address, phone, e-mail, hours, services, about", () => {
  const { facts, source } = extractFacts([
    { kind: "home", url: new URL("https://www.elektro-krause.de/"), html: HOME },
    { kind: "impressum", url: new URL("https://www.elektro-krause.de/impressum"), html: IMPRESSUM },
    { kind: "leistungen", url: new URL("https://www.elektro-krause.de/leistungen/"), html: LEISTUNGEN },
  ]);
  assert.equal(facts.name, "Elektro Krause", "the title part that matches the domain, not 'Startseite'");
  assert.equal(facts.street, "Bahnhofstraße 12");
  assert.equal(facts.plz, "03046");
  assert.equal(facts.city, "Cottbus");
  assert.equal(facts.phone, "0355 12345");
  assert.equal(facts.email, "info@elektro-krause.de");
  assert.equal(facts.hours, "Mo – Fr: 07:00 – 16:00 Uhr; Sa: nach Vereinbarung");
  assert.deepEqual(facts.services, ["Elektroinstallation", "Photovoltaik & Speicher", "E-Mobilität", "Smart Home"]);
  assert.match(facts.about, /^Elektro Krause ist Ihr Meisterbetrieb/);
  assert.equal(source.plz, "impressum");

  // Structured data wins; the phone in a tel: link counts.
  const ld = `<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebSite","name":"x"},{"@type":"HairSalon","name":"Salon Haarwerk | Potsdam","telephone":"+49 331 123456","address":{"streetAddress":"Lindenstraße 5","postalCode":"14467","addressLocality":"Potsdam"},"openingHours":["Tu-Fr 09:00-18:00","Sa 09:00-14:00"]}]}</script>`;
  const salon = extractFacts([{ kind: "home", url: new URL("https://salon-haarwerk.de/"), html: `<head>${ld}<title>Friseur Potsdam</title></head><body><a href="tel:0331123456">Anrufen</a></body>` }]).facts;
  assert.equal(salon.name, "Salon Haarwerk");
  assert.equal(salon.phone, "+49 331 123456");
  assert.equal(salon.street, "Lindenstraße 5");
  assert.equal(salon.hours, "Tu-Fr 09:00-18:00, Sa 09:00-14:00");
});

test("the description for the studio holds the facts and stays within the limit", () => {
  const facts = { name: "Elektro Krause", street: "Bahnhofstraße 12", plz: "03046", city: "Cottbus", phone: "0355 12345", email: "info@elektro-krause.de", hours: "Mo – Fr 7–16 Uhr", services: ["Elektroinstallation", "Wallbox"], about: "Meisterbetrieb seit 1998." };
  const brief = briefFromFacts(facts, "elektro-krause.de");
  for (const part of ["elektro-krause.de", "Unternehmen: Elektro Krause", "Adresse: Bahnhofstraße 12, 03046 Cottbus", "Telefon: 0355 12345", "E-Mail: info@elektro-krause.de",
    "Öffnungszeiten: Mo – Fr 7–16 Uhr", "Leistungen: Elektroinstallation, Wallbox", "Über uns: Meisterbetrieb seit 1998."]) assert.ok(brief.includes(part), part);
  const long = briefFromFacts({ ...facts, about: "Sehr lang. ".repeat(300) }, "elektro-krause.de");
  assert.ok(long.length <= 1200);
  assert.ok(long.includes("Telefon: 0355 12345"), "the facts stay, the about text is cut");
  assert.equal(briefFromFacts({ name: "", street: "", plz: "", city: "", phone: "", email: "", hours: "", services: [], about: "" }, "x.de").includes("Unternehmen:"), false);
});

test("reads the home page and the linked pages; the Impressum also when it is not linked", async () => {
  const { fetcher, asked } = fakeSite({
    "https://elektro-krause.de/": () => page("", 301, "text/html", { Location: "https://www.elektro-krause.de/" }),
    "https://www.elektro-krause.de/": HOME.replace('<a href="/impressum">Impressum</a>', ""),
    "https://www.elektro-krause.de/impressum": IMPRESSUM,
    "https://www.elektro-krause.de/leistungen/": LEISTUNGEN,
    "https://www.elektro-krause.de/kontakt.html": "<p>Schreiben Sie uns.</p>",
  });
  const site = await readSite(checkSiteUrl("elektro-krause.de"), { fetcher });
  assert.equal(site.error, undefined);
  assert.equal(site.host, "elektro-krause.de");
  assert.deepEqual(site.pages.map((p) => p.kind).sort(), ["home", "impressum", "kontakt", "leistungen"]);
  assert.equal(site.facts.plz, "03046");
  assert.match(site.brief, /Adresse: Bahnhofstraße 12, 03046 Cottbus/);
  assert.equal(asked.length, 5);
});

test("refuses what it cannot read: redirects to private hosts, blocked sites, no HTML, empty pages", async () => {
  const to = (location) => () => page("", 302, "text/html", { Location: location });
  assert.deepEqual(await readSite(checkSiteUrl("a.de"), fakeSite({ "https://a.de/": to("http://127.0.0.1/admin") })), { error: "unreachable" });
  assert.deepEqual(await readSite(checkSiteUrl("b.de"), fakeSite({ "https://b.de/": () => page("Bitte warten", 403) })), { error: "blocked" });
  assert.deepEqual(await readSite(checkSiteUrl("c.de"), fakeSite({ "https://c.de/": () => page("%PDF", 200, "application/pdf") })), { error: "not_html" });
  assert.deepEqual(await readSite(checkSiteUrl("d.de"), fakeSite({ "https://d.de/": '<div id="app"></div><script src="/app.js"></script>' })), { error: "empty" });
  assert.deepEqual(await readSite(checkSiteUrl("e.de"), { fetcher: async () => { throw new Error("timeout"); } }), { error: "unreachable" });
  let hops = 0;
  assert.deepEqual(await readSite(checkSiteUrl("f.de"), { fetcher: async () => page("", 302, "text/html", { Location: `https://f.de/${hops++}` }) }), { error: "unreachable" });
});

test("POST /api/website-studio/import: consent, address and rate limit; costs no AI step", async (t) => {
  const desk = fakeDesk();
  let aiCalls = 0;
  const env = { SUPPORT: desk.namespace, STUDIO_AI_ENABLED: "true", AI: { run: async () => { aiCalls += 1; } } };
  const call = (body) => handleStudio(new Request(`${origin}/api/website-studio/import`, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.7" }, body: JSON.stringify(body),
  }), env, new Set([origin]), undefined, {});
  t.mock.method(globalThis, "fetch", async (url) => {
    const routes = { "https://www.elektro-krause.de/": HOME, "https://www.elektro-krause.de/impressum": IMPRESSUM, "https://www.elektro-krause.de/leistungen/": LEISTUNGEN };
    return routes[url] ? page(routes[url]) : page("Not found", 404);
  });
  assert.deepEqual(await (await call({ url: "www.elektro-krause.de" })).json(), { error: "consent" });
  assert.deepEqual(await (await call({ url: "http://localhost", allowed: true })).json(), { error: "url" });
  const ok = await call({ url: "www.elektro-krause.de", allowed: true });
  assert.equal(ok.status, 200);
  const data = await ok.json();
  assert.equal(data.host, "elektro-krause.de");
  assert.equal(data.facts.phone, "0355 12345");
  assert.ok(data.found.includes("impressum"));
  assert.match(data.brief, /^Neugestaltung der bestehenden Website elektro-krause\.de/);
  assert.equal(aiCalls, 0);
  assert.ok(desk.calls.some(([kind, name, limit]) => kind === "hour" && name.startsWith("ip:studio-import:") && limit === 15));
  const limited = fakeDesk({ perIp: false });
  const refused = await handleStudio(new Request(`${origin}/api/website-studio/import`, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ url: "www.elektro-krause.de", allowed: true }),
  }), { ...env, SUPPORT: limited.namespace }, new Set([origin]), undefined, {});
  assert.equal(refused.status, 429);
  const foreign = await handleStudio(new Request(`${origin}/api/website-studio/import`, { method: "POST", headers: { Origin: "https://evil.example", "Content-Type": "application/json" }, body: "{}" }), env, new Set([origin]), undefined, {});
  assert.equal(foreign.status, 403);
});
