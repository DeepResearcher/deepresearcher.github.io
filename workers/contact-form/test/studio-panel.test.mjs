import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { handleStudio } from "../src/studio.js";
import { loginHash } from "../src/studio-session.js";
import {
  attachStudioProject, createStudioProject, markStudioPaid, saveStudioHandoff, saveStudioLogin, saveStudioState, setStudioCustomer,
  setStudioSite, studioPanel, studioSite,
} from "../src/studio-store.js";
import { fakeDesk } from "./fake-desk.mjs";

const origin = "https://www.narli-digital.de";
const WEBHOOK_SECRET = "whsec_test_secret";

function setup() {
  const desk = fakeDesk();
  const env = { SUPPORT: desk.namespace, STUDIO_AI_ENABLED: "true", STRIPE_SECRET_KEY: "sk_test_123", STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET };
  const call = (path, { method = "GET", body, cookie = "", headers = {} } = {}) => handleStudio(new Request(`${origin}${path}`, {
    method,
    headers: { Origin: origin, "CF-Connecting-IP": "203.0.113.5", ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  }), env, new Set([origin]), undefined, {});
  return { desk, env, call };
}

async function signInAs(desk, email) {
  const token = randomBytes(24).toString("hex");
  saveStudioLogin(desk.sql, { hash: await loginHash(token), kind: "session", email, expiresAt: Date.now() + 60_000 });
  return `nd_studio_konto=${token}`;
}

const html = (text) => `<section><h1>${text}</h1></section>`;

/** A paid project of `email` with one handed-over version. */
function order(sql, { id, email, plan = "diy", social = "", at = 1_000 }) {
  createStudioProject(sql, { id, key: "k".repeat(48), now: at });
  saveStudioState(sql, id, "k".repeat(48), JSON.stringify({ versions: [{ html: html("Version 1"), label: "Erster Entwurf" }], current: 0, chat: [], brief: "Neugestaltung.\nUnternehmen: Elektro Krause\nTelefon: 0355 12345" }), at);
  markStudioPaid(sql, id, { plan, social, email, amount: 3990, checkoutId: `cs_${id}`, subscription: social ? `sub_${id}` : "", now: at });
  attachStudioProject(sql, id, email);
}

test("the panel shows the address's orders: status, handed-over version, changes since, the site", () => {
  const { sql } = fakeDesk();
  order(sql, { id: "aaaaaa-000000000001", email: "kunde@example.com", at: 1_000 });
  order(sql, { id: "bbbbbb-000000000002", email: "kunde@example.com", plan: "service", social: "start", at: 2_000 });
  order(sql, { id: "cccccc-000000000003", email: "jemand@example.com" });
  createStudioProject(sql, { id: "dddddd-000000000004", key: "k".repeat(48) });
  attachStudioProject(sql, "dddddd-000000000004", "kunde@example.com");

  saveStudioHandoff(sql, "aaaaaa-000000000001", "k".repeat(48), { name: "Anna", email: "kunde@example.com", company: "Elektro Krause GmbH" }, 3_000);
  let panel = studioPanel(sql, "kunde@example.com");
  assert.deepEqual(panel.orders.map((o) => o.id), ["bbbbbb-000000000002", "aaaaaa-000000000001"], "newest order first, only this address's");
  assert.equal(panel.drafts, 1, "the free project counts as a draft");
  const [service, diy] = panel.orders;
  assert.equal(service.title, "Elektro Krause", "the company line of the description");
  assert.equal(service.social, "start");
  assert.equal(service.approved, null);
  assert.equal(diy.title, "Elektro Krause GmbH", "the company from the handed-over details");
  assert.equal(diy.status, "submitted");
  assert.deepEqual(diy.approved, { at: 3_000, label: "Erster Entwurf" });
  assert.equal(diy.changed, false);
  assert.equal(diy.billing, true, "the Checkout session finds the Stripe customer");

  // Published; then edited in the studio and handed over again: "submitted" until we publish the changes.
  setStudioSite(sql, "aaaaaa-000000000001", { url: "https://www.elektro-krause.de", publishedAt: 5_000, hostingUntil: 9_000 });
  sql.exec("UPDATE projects SET status = 'published' WHERE id = ?", "aaaaaa-000000000001");
  saveStudioState(sql, "aaaaaa-000000000001", "k".repeat(48), JSON.stringify({ versions: [{ html: html("Version 1"), label: "Erster Entwurf" }, { html: html("Version 2"), label: "Neue Farben" }], current: 1, chat: [], brief: "" }));
  panel = studioPanel(sql, "kunde@example.com");
  const published = panel.orders.find((o) => o.id === "aaaaaa-000000000001");
  assert.equal(published.changed, true, "the studio holds changes made after the handover");
  assert.deepEqual(published.site, { url: "https://www.elektro-krause.de", publishedAt: 5_000, hostingUntil: 9_000 });
  const again = saveStudioHandoff(sql, "aaaaaa-000000000001", "k".repeat(48), { name: "Anna", email: "kunde@example.com" }, 6_000);
  assert.equal(again.republish, true);
  assert.equal(again.project.status, "submitted");
  assert.equal(studioPanel(sql, "kunde@example.com").orders.find((o) => o.id === "aaaaaa-000000000001").changed, false);

  setStudioCustomer(sql, "aaaaaa-000000000001", "cus_123");
  assert.equal(studioSite(sql, "aaaaaa-000000000001").customer, "cus_123");
  assert.equal(studioSite(sql, "aaaaaa-000000000001").url, "https://www.elektro-krause.de", "the customer does not touch the site");
});

test("an order's title is short: the company, or the first part of the description", async () => {
  const { panelTitle } = await import("../src/studio-store.js");
  assert.equal(panelTitle("Elektro Krause in Cottbus: Elektroinstallation, Photovoltaik und Wallboxen. Modern und vertrauenswürdig."), "Elektro Krause in Cottbus");
  assert.equal(panelTitle("Salon Haarwerk"), "Salon Haarwerk");
  const long = panelTitle("Wir sind ein kleiner Familienbetrieb mit langer Tradition im Herzen der schönen Stadt Potsdam und mehr");
  assert.ok(long.length <= 72 && long.endsWith(" …") && !long.includes("Potsdam und"));
});

test("GET /api/website-studio/panel: signed out, then the orders of the signed-in address", async () => {
  const { desk, call } = setup();
  order(desk.sql, { id: "aaaaaa-000000000001", email: "kunde@example.com" });
  assert.deepEqual(await (await call("/api/website-studio/panel")).json(), { account: null });
  const data = await (await call("/api/website-studio/panel", { cookie: await signInAs(desk, "kunde@example.com") })).json();
  assert.equal(data.account.email, "kunde@example.com");
  assert.equal(data.renewalCents, 4990);
  assert.equal(data.orders.length, 1);
  assert.equal(data.orders[0].planName, "Selbst gestalten");
  assert.equal(JSON.stringify(data).includes("k".repeat(48)), false, "never the project key");
  const other = await (await call("/api/website-studio/panel", { cookie: await signInAs(desk, "jemand@example.com") })).json();
  assert.deepEqual(other.orders, []);
});

test("POST /api/website-studio/panel/billing: Stripe's portal for the address's own orders, with our configuration", async (t) => {
  const { desk, call } = setup();
  order(desk.sql, { id: "aaaaaa-000000000001", email: "kunde@example.com" });
  order(desk.sql, { id: "cccccc-000000000003", email: "jemand@example.com" });
  const sent = [];
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const path = String(url).replace("https://api.stripe.com/v1/", "");
    sent.push({ method: init.method || "GET", path, body: init.body ? decodeURIComponent(init.body) : "" });
    if (path === "checkout/sessions/cs_aaaaaa-000000000001") return Response.json({ id: "cs_aaaaaa-000000000001", customer: "cus_kunde" });
    if (path === "billing_portal/configurations") return Response.json({ id: "bpc_narli" });
    if (path === "billing_portal/sessions") return Response.json({ url: "https://billing.stripe.com/p/session/test_1" });
    return Response.json({ error: { message: "unexpected" } }, { status: 400 });
  });
  const cookie = await signInAs(desk, "kunde@example.com");
  assert.equal((await call("/api/website-studio/panel/billing", { method: "POST", body: { id: "aaaaaa-000000000001" } })).status, 401);
  assert.equal((await call("/api/website-studio/panel/billing", { method: "POST", body: { id: "cccccc-000000000003" }, cookie })).status, 404, "not someone else's order");

  const ok = await call("/api/website-studio/panel/billing", { method: "POST", body: { id: "aaaaaa-000000000001" }, cookie });
  assert.deepEqual(await ok.json(), { url: "https://billing.stripe.com/p/session/test_1" });
  const config = sent.find((s) => s.path === "billing_portal/configurations").body;
  for (const part of ["features[invoice_history][enabled]=true", "features[subscription_cancel][mode]=at_period_end", "default_return_url=https://www.narli-digital.de/kundenbereich"]) {
    assert.ok(config.includes(part), part);
  }
  const portal = sent.find((s) => s.path === "billing_portal/sessions").body;
  for (const part of ["customer=cus_kunde", "configuration=bpc_narli", "return_url=https://www.narli-digital.de/kundenbereich"]) assert.ok(portal.includes(part), part);
  assert.equal(studioSite(desk.sql, "aaaaaa-000000000001").customer, "cus_kunde", "kept for next time");

  sent.length = 0;
  await call("/api/website-studio/panel/billing", { method: "POST", body: { id: "aaaaaa-000000000001" }, cookie });
  assert.deepEqual(sent.map((s) => s.path), ["billing_portal/sessions"], "the customer and the configuration are kept");

  const foreign = await call("/api/website-studio/panel/billing", { method: "POST", body: { id: "aaaaaa-000000000001" }, cookie, headers: { Origin: "https://evil.example" } });
  assert.equal(foreign.status, 403);
});

test("webhook: a subscription cancelled in the portal ends with the paid month; a resumed one runs on", async () => {
  const { desk, call } = setup();
  order(desk.sql, { id: "bbbbbb-000000000002", email: "kunde@example.com", social: "start" });
  const send = (object) => {
    const payload = JSON.stringify({ type: "customer.subscription.updated", data: { object } });
    const t = Math.floor(Date.now() / 1000);
    const signature = `t=${t},v1=${createHmac("sha256", WEBHOOK_SECRET).update(`${t}.${payload}`).digest("hex")}`;
    return call("/api/website-studio/stripe-webhook", { method: "POST", body: payload, headers: { "Stripe-Signature": signature, Origin: "" } });
  };
  const social = () => desk.sql.exec("SELECT social_status FROM projects WHERE id = ?", "bbbbbb-000000000002").toArray()[0].social_status;
  await send({ id: "sub_bbbbbb-000000000002", cancel_at_period_end: true, metadata: { app: "bildoria" } });
  assert.equal(social(), "active", "other apps on the Stripe account are ignored");
  await send({ id: "sub_bbbbbb-000000000002", cancel_at_period_end: true, metadata: { app: "narli-studio" } });
  assert.equal(social(), "ending");
  await send({ id: "sub_bbbbbb-000000000002", cancel_at_period_end: false, cancel_at: null, metadata: { app: "narli-studio" } });
  assert.equal(social(), "active");
});

test("admin: the site's address and dates are checked", async () => {
  // studio-admin.js imports cloudflare: modules (via support-routes.js), so cleanSite is read from the source here.
  const source = readFileSync(new URL("../src/studio-admin.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const start = source.indexOf("export function cleanSite");
  const code = source.slice(start, source.indexOf("\n}\n", start) + 2).replace("export function", "function");
  const cleanSite = new Function(`${code}; return cleanSite;`)();
  assert.deepEqual(cleanSite({ url: " https://www.elektro-krause.de ", publishedAt: "2026-12-13", hostingUntil: "2027-12-13" }),
    { url: "https://www.elektro-krause.de", publishedAt: Date.parse("2026-12-13T12:00:00Z"), hostingUntil: Date.parse("2027-12-13T12:00:00Z") });
  assert.deepEqual(cleanSite({ url: "", publishedAt: "", hostingUntil: "" }), { url: "", publishedAt: null, hostingUntil: null });
  assert.equal(cleanSite({ url: "javascript:alert(1)" }), null);
  assert.equal(cleanSite({ url: "elektro-krause.de" }), null);
  assert.equal(cleanSite({ url: "https://x.de", publishedAt: "13.12.2026" }), null);
});
