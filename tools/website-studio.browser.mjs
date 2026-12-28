// Local browser regression tests. Run with Node 22.18+, Playwright and its Chromium installed:
// node --test tools/website-studio.browser.mjs
// All HTTP requests stay in the fixture. The Worker uses the same in-memory DB as its unit tests.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { join, extname, resolve, sep } from "node:path";
import { fakeDesk } from "../workers/contact-form/test/fake-desk.mjs";
import { handleStudio } from "../workers/contact-form/src/studio.js";
import { sha256Hex } from "../workers/contact-form/src/support-core.js";

const { chromium } = createRequire(import.meta.url)("playwright");
const root = resolve(import.meta.dirname, "..");
const origin = "https://www.narli-digital.de";
const studio = origin + "/website-studio";
const api = "/api/website-studio";
const code = "d".repeat(48);
const example = '<main class="p-12"><h1 class="text-6xl">Unser Beispiel-Friseur</h1><p>Berlin Mitte</p></main>';
const types = {
  ".html": "text/html; charset=utf-8", ".css": "text/css", ".mjs": "application/javascript",
  ".js": "application/javascript", ".svg": "image/svg+xml", ".webp": "image/webp",
};
const browser = await chromium.launch();
const originalFetch = globalThis.fetch;
globalThis.fetch = async () => { throw Error("offline"); };
after(async () => {
  globalThis.fetch = originalFetch;
  await browser.close();
});

async function visit(t, options = {}, suffix = "") {
  const { width = 1280, height = 640 } = options;
  const ctx = await browser.newContext({ viewport: { width, height }, serviceWorkers: "block", locale: "de-DE" });
  const errors = [];
  t.after(async () => {
    await ctx.close();
    assert.deepEqual(errors, []);
  });
  const desk = fakeDesk();
  await desk.stub.createStudioInvite({ hash: await sha256Hex(code), expiresAt: Date.now() + 3600000 });
  const requests = [];
  let loginUrl;
  class EmailMessage {
    constructor(from, to, raw) { this.raw = raw; }
  }
  const env = {
    STUDIO_AI_ENABLED: "true", STUDIO_PAYWALL: "true", STRIPE_SECRET_KEY: "dummy",
    STRIPE_WEBHOOK_SECRET: "dummy", SUPPORT: desk.namespace,
    CONTACT_FROM: "website@example.test",
    MAIL: { send: async message => {
      const body = Buffer.from(message.raw.split("\r\n\r\n")[1], "base64").toString();
      loginUrl = body.split("\r\n").find(line => line.startsWith(studio + "#anmelden="));
    } },
    AI: { run: async () => {
      if (options.cutOff > 0) {
        options.cutOff--;
        const half = JSON.stringify({ response: example.slice(0, 60) });
        const end = JSON.stringify({ choices: [{ finish_reason: "length" }] });
        return new Response("data: " + half + "\n\ndata: " + end + "\n\n").body;
      }
      const data = JSON.stringify({ response: options.empty ? "" : options.answers?.shift() ?? example });
      return new Response("data: " + data + "\n\ndata: [DONE]\n\n").body;
    } },
  };
  if (!options.fresh) await ctx.addInitScript(() => {
    try { localStorage.setItem("nd-cookie-consent", "rejected"); } catch { /* sandboxed frame */ }
  });
  await ctx.route("**/*", async route => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    if (url.origin !== origin) return route.abort();
    if (path === "/studio-frame" && options.frameOff) return route.abort();
    if (path.startsWith(api) || path === "/studio-frame") {
      const action = path.slice(api.length);
      const post = req.method() === "POST";
      if (post) requests.push({ action, data: req.postDataJSON() });
      if (action === "/import" && options.blocked) return route.fulfill({ status: 422, json: { error: "blocked" } });
      if (action === "/import" && options.importDown) return route.fulfill({ status: 500, body: "" });
      if (action === "/import") return route.fulfill({ json: {
        host: "beispiel.de", brief: "Importierte Bäckerei in Brandenburg mit Vollkornbrot", facts: { name: "Bäckerei" },
      } });
      if (action === "/account" && options.signed) {
        return route.fulfill({ json: { account: { email: "studio@example.test", projects: [] } } });
      }
      if (action === "/checkout") return route.fulfill({ status: 503, json: { error: "payment_off" } });
      if (action === "/project" && req.method() === "GET") {
        if (options.exhausted) return route.fulfill({ json: {
          offer: { paywall: true, free: 3 }, project: { ref: "old", paid: false, left: 0 },
        } });
        if (options.unavailable) return route.fulfill({ status: 503, json: {} });
        await options.gate;
      }
      if (req.method() === "PUT" && options.brokenSync) return route.fulfill({ status: 503, json: {} });
      if (path === api) await options.modelGate;
      const headers = await req.allHeaders();
      const workerRequest = new Request(req.url(), {
        method: req.method(), headers: { ...headers, origin, "cf-connecting-ip": "203.0.113.5" },
        body: req.postData() || undefined,
      });
      const response = await handleStudio(workerRequest, env, new Set([origin]), {}, { EmailMessage });
      if (!response) return route.abort();
      return route.fulfill({
        status: response.status, headers: Object.fromEntries(response.headers), body: await response.text(),
      });
    }
    if (path.startsWith("/api/")) return route.fulfill({ json: {} });
    const file = join(root, path === "/website-studio" ? "website-studio.html" : path);
    if (!file.startsWith(root + sep) || !types[extname(file)] || !existsSync(file)) return route.abort();
    return route.fulfill({ contentType: types[extname(file)], body: readFileSync(file) });
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(studio + suffix, { waitUntil: "domcontentloaded" });
  const q = selector => page.locator(selector);
  const click = selector => q(selector).click();
  const business = async () => {
    await q("#guide-business [name=company]").fill("Salon Test");
    await q("#guide-offer").fill("Styling und Haarschnitte");
    await click("#guide-business [type=submit]");
  };
  const rendered = async () => {
    await page.frameLocator("#v0-frame").locator("h1").waitFor();
    await q("#v0-select:enabled").waitFor();
  };
  const openMail = async () => {
    await q("#account-msg.is-good").waitFor();
    assert.ok(loginUrl);
    const tab = await ctx.newPage();
    tab.setDefaultTimeout(15000);
    tab.on("pageerror", error => errors.push(error.message));
    await tab.goto(loginUrl);
    return tab;
  };
  return { page, q, click, business, rendered, openMail, posts: action => requests.filter(item => item.action === action) };
}

test("first visit on a phone waits for initialization, renders automatically, then offers plans", async t => {
  const { promise: gate, resolve: ready } = Promise.withResolvers();
  const { promise: modelGate, resolve: finish } = Promise.withResolvers();
  const { q, click, business, rendered, posts, page } = await visit(t, { fresh: true, width: 360, height: 740, gate, modelGate });
  assert.equal(await q("[data-path]:visible").count(), 0);
  ready();
  await q("#guide[data-page=choice]").waitFor();
  assert.equal(await q("#guide button:visible").count(), 2);
  assert.equal(await q("#open-package").isVisible(), false);
  await click("[data-path=new]");
  await click("#guide-business [type=submit]");
  assert.ok(await q("#business-msg").isVisible());
  await business();
  await click("#guide-style [value='Klar und modern']");
  await page.reload();
  await q("#v0-input").waitFor();
  assert.match(await q("#v0-input").inputValue(), /Salon Test/);
  assert.equal(posts("").length, 0);
  await click("#v0-send");
  await q("#v0-progress").waitFor();
  assert.ok((await q("#v0-progress").boundingBox()).y < 740);
  assert.equal(await q("#mobile-package").isVisible(), false);
  finish();
  await rendered();
  assert.match(posts("")[0].data.brief, /Klar und modern/);
  const box = await q("#v0-frame").boundingBox();
  assert.ok(box.y >= 0 && box.y + box.height <= 740);
  await click("#mobile-package");
  await click("#checkout-form [value=service]");
  await click("#checkout-form [name=social]");
  await click("#package-help");
  await q(".nd-chat-close").waitFor();
  assert.equal(await q("#package-dialog").isVisible(), false);
  await click(".nd-chat-close");
  await q("#package-dialog").waitFor();
  assert.equal(await q("#plan-total").innerText(), "139,80 €");
  assert.equal(await q("#plan-consents").isVisible(), false);
  await click("#checkout");
  await q("#account-dialog").waitFor();
  assert.equal(posts("/checkout").length, 0);
});

test("invited renewal requires permission, uses one step and survives reload", async t => {
  const { q, click, posts, rendered, page } = await visit(t, { width: 320, height: 640 }, "?website=beispiel.de#einladung=" + code);
  await click("[data-path=renew]");
  await click("#v0-invite-activate");
  await q("#v0-import-url").waitFor();
  assert.equal(await q("#v0-import-url").inputValue(), "beispiel.de");
  assert.match(await q("#guide-foot").innerText(), /10 kostenlose/);
  await click("#v0-import-send");
  assert.ok(await q("#v0-import-msg").isVisible());
  assert.equal(posts("/import").length, 0);
  await click("#v0-import [name=allowed]");
  await click("#v0-import-send");
  await q("#v0-input").waitFor();
  assert.match(await q("#v0-input").inputValue(), /Bäckerei/);
  assert.equal(posts("").length, 0);
  await click("#v0-send");
  await rendered();
  assert.match(await q("#v0-meter").innerText(), /9 von 10/);
  await page.reload();
  await rendered();
  assert.equal(posts("").length, 1);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

test("retry empty output without losing credits, switch out of code, preserve the locked draft", async t => {
  const options = { empty: true, unavailable: true };
  const { q, page, click, posts, business, rendered } = await visit(t, options, "?path=new");
  await q("#guide-retry").waitFor();
  options.unavailable = false;
  await click("#guide-retry");
  await business();
  await click("#v0-send");
  await q("#guide-msg").waitFor();
  assert.match(await q("#guide-foot").innerText(), /3 kostenlose/);
  assert.equal(posts("").length, 2, "one automatic second try, not more");
  options.empty = false;
  await click("#v0-send");
  await rendered();
  assert.match(await q("#v0-meter").innerText(), /2 von 3/);
  await click("#v0-new");
  await click("[data-path=new]");
  await q("#guide-offer").fill("Neuer Entwurf");
  await page.reload();
  await q("#guide-offer").waitFor();
  assert.equal(await q("#guide-offer").inputValue(), "Neuer Entwurf");
  await click("#guide-return");
  await rendered();
  await click("[data-tab=code]");
  const input = q("#v0-edit-input");
  await input.fill("Farben ändern");
  await input.press("Enter");
  assert.equal(posts("").length, 3);
  await click("#v0-edit-send");
  await q("#v0-versions option[value='1']").waitFor({ state: "attached" });
  await rendered();
  assert.ok(await q("#v0-stage").isVisible());
  await input.fill("Text kürzen");
  await click("#v0-edit-send");
  await q("#v0-versions option[value='2']").waitFor({ state: "attached" });
  await q("#v0-lock").waitFor();
  assert.equal(await q("#v0-new").isVisible(), false);
  await page.reload();
  await q("#v0-lock").waitFor();
  assert.equal(await q("#v0-versions option").count(), 3);
});

test("a cut-off answer is tried once more by itself: no error, one step used", async t => {
  const options = { cutOff: 1 };
  const { q, click, posts, business, rendered } = await visit(t, options, "?path=new");
  await business();
  await click("#v0-send");
  await rendered();
  assert.equal(posts("").length, 2);
  assert.match(await q("#v0-meter").innerText(), /2 von 3/);
  options.cutOff = 1;
  await q("#v0-edit-input").fill("Farben ändern");
  await click("#v0-edit-send");
  await q("#v0-versions option[value='1']").waitFor({ state: "attached" });
  await rendered();
  assert.equal(posts("").length, 4);
  assert.match(await q("#v0-meter").innerText(), /1 von 3/);
  assert.equal(await q("#v0-edit-input").inputValue(), "");
});

test("unsaved changes block orders, failed iframe retries only the preview", async t => {
  const options = { signed: true, brokenSync: true, frameOff: true };
  const { q, click, business, posts, rendered, page } = await visit(t, options, "?path=new");
  await business();
  await click("#v0-send");
  await q("#save-alert").waitFor();
  await q("#frame-error").waitFor();
  options.frameOff = false;
  await click("#retry-frame");
  await rendered();
  assert.equal(posts("").length, 1);
  await page.reload();
  await rendered();
  await click("#open-package");
  await click("#checkout-form [name=terms]");
  await click("#checkout-form [name=start]");
  await click("#checkout");
  await q("#checkout-msg").waitFor();
  assert.match(await q("#checkout-msg").innerText(), /gespeichert/);
  assert.equal(posts("/checkout").length, 0);
  options.brokenSync = false;
  await click("#checkout");
  await q("#checkout-msg").filter({ hasText: "Online-Zahlung" }).waitFor();
  assert.equal(posts("/checkout").length, 1);
});

test("a login link in another tab resumes the chosen plan without authorizing an order", async t => {
  const options = { brokenSync: true };
  const { q, click, rendered, openMail, posts } = await visit(t, options, "?branche=friseur");
  await q("#v0-input").waitFor();
  assert.match(await q("#v0-input").inputValue(), /Salon Haarwerk/);
  await click("#v0-send");
  await rendered();
  await click("#open-package");
  await click("#checkout-form [value=service]");
  await click("#checkout-form [name=social]");
  await click("#package-channels [value=Instagram]");
  await click("#checkout");
  await q("#account-form [name=email]").fill("studio@example.test");
  await click("#account-link");
  await q("#account-msg").filter({ hasText: "gespeichert" }).waitFor();
  assert.equal(posts("/login").length, 0);
  options.brokenSync = false;
  await click("#account-link");
  const tab = await openMail();
  await tab.locator("#package-dialog").waitFor();
  assert.equal(await tab.locator("#plan-total").innerText(), "139,80 €");
  assert.ok(await tab.locator("#package-channels [value=Instagram]").isChecked());
  assert.equal(await tab.locator("#plan-consents input:checked").count(), 0);
  await tab.locator("#checkout").click();
  assert.equal(posts("/checkout").length, 0);
});

test("an unreadable website offers manual entry and reimport preserves edits", async t => {
  const options = { blocked: true };
  const { page, q, click, posts } = await visit(t, options, "?path=renew");
  await q("#v0-import-url").fill("beispiel.de");
  await click("#v0-import [name=allowed]");
  await click("#v0-import-send");
  await q("#v0-import-msg").filter({ hasText: "selbst eingeben" }).waitFor();
  await click("#guide-manual");
  await q("#guide-business").waitFor();
  await click("#guide-back");
  await click("[data-path=renew]");
  options.blocked = false;
  await click("#v0-import-send");
  const description = "Eigene Ergänzung zur Bäckerei";
  await q("#v0-input").fill(description);
  await click("#guide-back");
  await click("#v0-import-send");
  await q("#v0-input").waitFor();
  assert.equal(await q("#v0-input").inputValue(), description);
  await click("#guide-back");
  await click("#guide-manual");
  await q("#guide-business [name=company]").fill("Bäckerei");
  await q("#guide-offer").fill("Kuchen");
  page.once("dialog", dialog => dialog.dismiss());
  await click("#guide-business [type=submit]");
  assert.equal(await q("#v0-input").inputValue(), description);
  assert.equal(posts("").length, 0);
});

test("an older exhausted project with no usable draft offers recovery without checkout", async t => {
  const { q, click, posts } = await visit(t, { exhausted: true });
  await q("#guide[data-page=empty]").waitFor();
  assert.equal(await q("#open-package").isVisible(), false);
  await click("#guide [data-open-account]");
  await q("#account-dialog").waitFor();
  assert.equal(posts("").length, 0);
});

test("the AI's form stays in the design without a target, an impossible image address becomes a placeholder", async t => {
  const answers = ['<main><h1>Salon</h1><img src="https://[Ihre-Domain]/foto.jpg" alt="Laden">'
    + '<form action="https://example.test/x" method="post"><input name="name"><button formaction="https://example.test/y">Senden</button></form></main>'];
  const { page, q, click, business, rendered } = await visit(t, { answers }, "?path=new");
  await business();
  await click("#v0-send");
  await rendered();
  const design = page.frameLocator("#v0-frame");
  assert.equal(await design.locator("form input").count(), 1);
  assert.equal(await design.locator("[action], [formaction]").count(), 0);
  assert.match(await design.locator("[role=img]").innerText(), /Ihr Foto: Laden/);
  assert.match(await q("#v0-meter").innerText(), /2 von 3/);
});

test("a table cell is replaced in its place, a section the Worker would refuse is not sent", async t => {
  const answers = [
    '<main><h1>Preise</h1><section id="big"><p>' + "Text ".repeat(2600) + '</p></section>'
      + '<table><tbody><tr><td>Schnitt</td><td id="price">30 €</td></tr></tbody></table></main>',
    "<td>35 €</td>",
  ];
  const { page, q, click, business, rendered, posts } = await visit(t, { answers }, "?path=new");
  await business();
  await click("#v0-send");
  await rendered();
  const design = page.frameLocator("#v0-frame");
  await click("#v0-select");
  await design.locator("#big p").click({ position: { x: 5, y: 5 } });
  await q("#edit-alert").filter({ hasText: "zu groß" }).waitFor();
  assert.equal(await q("#v0-selection").isVisible(), false);
  await design.locator("#price").click();
  await q("#v0-selection").waitFor();
  assert.equal(await q("#edit-alert").isVisible(), false);
  await q("#v0-edit-input").fill("Preis auf 35 € ändern");
  await click("#v0-edit-send");
  await q("#v0-versions option[value='1']").waitFor({ state: "attached" });
  await rendered();
  assert.deepEqual(await design.locator("tr > td").allInnerTexts(), ["Schnitt", "35 €"]);
  assert.equal(posts("").length, 2);
});

test("a sector link asks before it replaces typed details; a failing import does not blame the website", async t => {
  const { page, q, click } = await visit(t, { importDown: true }, "?path=new");
  await q("#guide-offer").fill("Meine Leistungen");
  let asked = 0;
  page.on("dialog", dialog => { asked += 1; return asked === 1 ? dialog.dismiss() : dialog.accept(); });
  await page.goto(studio + "?branche=friseur");
  await q("#guide-offer").waitFor();
  assert.equal(await q("#guide-offer").inputValue(), "Meine Leistungen");
  await page.goto(studio + "?branche=friseur");
  await q("#v0-input").waitFor();
  assert.match(await q("#v0-input").inputValue(), /Salon Haarwerk/);
  await page.goto(studio + "?path=renew");
  assert.equal(asked, 2, "an untouched example is no typed text");
  await q("#v0-import-url").fill("beispiel.de");
  await click("#v0-import [name=allowed]");
  await click("#v0-import-send");
  await q("#v0-import-msg").filter({ hasText: "bei uns" }).waitFor();
});

test("the QR code dialog refuses what is no web address and downloads the code as PNG and SVG", async t => {
  const { page, q, click } = await visit(t, { width: 390, height: 844 });
  await click("#v0-qr");
  await q(".qr-dialog[open]").waitFor();
  for (const wrong of ["", "Salon Clara", "salon", "javascript:alert(1)", "ftp://salon-clara.de"]) {
    await q("#qr-address").fill(wrong);
    await click(".qr-primary");
    assert.equal(await q("#qr-error").isVisible(), true, wrong);
    assert.equal(await q(".qr-preview img").isVisible(), false, wrong);
  }
  await q("#qr-address").fill("www.salon-clara.de");
  await q("#qr-text").fill('Preise & "Termine" <b>');
  assert.equal(await q("#qr-error").isVisible(), false);
  assert.equal(await q(".qr-preview img").getAttribute("alt"), "QR-Code für https://www.salon-clara.de/");
  assert.ok(await q(".qr-preview img").evaluate(async image => { await image.decode(); return image.naturalWidth > 0; }));
  const save = async selector => {
    const [file] = await Promise.all([page.waitForEvent("download"), click(selector)]);
    return { name: file.suggestedFilename(), data: readFileSync(await file.path()) };
  };
  const png = await save(".qr-primary");
  assert.equal(png.name, "qr-code-salon-clara.de.png");
  assert.equal(png.data.subarray(1, 4).toString(), "PNG");
  assert.ok(png.data.readUInt32BE(16) >= 1600);
  const svg = await save(".qr-secondary");
  assert.equal(svg.name, "qr-code-salon-clara.de.svg");
  assert.match(svg.data.toString(), /Preise &amp; &quot;Termine&quot; &lt;b&gt;<\/text>/);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.keyboard.press("Escape");
  await click("#v0-qr");
  assert.equal(await q("#qr-address").inputValue(), "www.salon-clara.de");
});
