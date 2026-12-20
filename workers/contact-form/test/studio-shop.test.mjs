import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { handleStudio } from "../src/studio.js";
import {
  FREE_PROMPTS, PAID_PROMPTS, PLANS, SOCIAL_START, cleanHandoff, cleanState, encodeForm, orderTotal, parseProjectToken, verifyStripeSignature,
} from "../src/studio-shop.js";
import {
  INVITE_PROMPTS, attachStudioProject, cleanStudioProjects, createStudioInvite, createStudioProject, currentVersion, hashPassword, markStudioPaid, passwordMatches, redeemStudioInvite, saveStudioLogin, saveStudioState, studioAccountProjects,
  registerStudioUser, studioAccounts, studioProject, studioSessionEmail, studioStats, studioTrials, useStudioLink, useStudioPrompt, verifyStudioUser,
} from "../src/studio-store.js";
import { loginHash } from "../src/studio-session.js";
import { sha256Hex } from "../src/support-core.js";
import { fakeDesk } from "./fake-desk.mjs";

const origin = "https://www.narli-digital.de";
const origins = new Set([origin]);
const WEBHOOK_SECRET = "whsec_test_secret";

const sse = (text) => new ReadableStream({
  start(controller) {
    controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ response: text })}\n\ndata: [DONE]\n`));
    controller.close();
  },
});

function setup({ paywall = true, today = true, ai } = {}) {
  const desk = fakeDesk({ today });
  const mails = [];
  const env = {
    SUPPORT: desk.namespace,
    STUDIO_AI_ENABLED: "true",
    AI: ai || { run: async () => sse("<header><h1>Bäckerei Morgenkruste</h1></header>") },
    CONTACT_FROM: "website@narli-digital.de",
    CONTACT_TO: "owner@example.com",
    MAIL: { send: async (message) => { mails.push(message); } },
    ...(paywall ? { STRIPE_SECRET_KEY: "sk_test_123", STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET } : {}),
  };
  class EmailMessage { constructor(from, to, raw) { Object.assign(this, { from, to, raw }); } }
  const call = (request) => handleStudio(request, env, origins, undefined, { EmailMessage });
  return { desk, env, mails, call };
}

const request = (path, { method = "POST", body, cookie, from = origin, headers = {} } = {}) => new Request(`${origin}${path}`, {
  method,
  headers: {
    ...(from ? { Origin: from } : {}),
    ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    "CF-Connecting-IP": "203.0.113.9",
    ...(cookie ? { Cookie: cookie } : {}),
    ...headers,
  },
  body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
});

/** A signed-in session for `email` (ordering needs one): the account cookie to add to a request's cookies. */
async function signInAs(desk, email = "kunde@example.com") {
  const token = randomBytes(24).toString("hex");
  saveStudioLogin(desk.sql, { hash: await loginHash(token), kind: "session", email, expiresAt: Date.now() + 60_000 });
  return `nd_studio_konto=${token}`;
}

const cookieOf = (response) => (response.headers.get("Set-Cookie") || "").split(";")[0];
const create = { mode: "create", brief: "Bäckerei Morgenkruste in Potsdam mit Sauerteigbrot." };

function signed(payload, secret = WEBHOOK_SECRET, t = Math.floor(Date.now() / 1000)) {
  return `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex")}`;
}

function webhook(call, event, secret) {
  const payload = JSON.stringify(event);
  return call(request("/api/website-studio/stripe-webhook", { body: payload, from: null, headers: { "Stripe-Signature": signed(payload, secret) } }));
}

const session = (project, overrides = {}) => ({
  id: "cs_test_a1b2c3d4e5f6",
  object: "checkout.session",
  status: "complete",
  payment_status: "paid",
  client_reference_id: project,
  currency: "eur",
  amount_total: 3990,
  customer_details: { email: "kunde@example.com" },
  payment_intent: "pi_123",
  metadata: { app: "narli-studio", project, plan: "diy", social: "" },
  ...overrides,
});

test("three free prompts, then the project is locked; a failed AI call gives its prompt back", async () => {
  const { call } = setup();
  const first = await call(request("/api/website-studio", { body: create }));
  assert.equal(first.status, 200);
  assert.equal(await first.text(), "<header><h1>Bäckerei Morgenkruste</h1></header>");
  const cookie = cookieOf(first);
  assert.match(cookie, /^nd_studio=[0-9a-z]+-[0-9a-f]{12}\.[0-9a-f]{48}$/);
  assert.match(first.headers.get("Set-Cookie"), /HttpOnly; Secure; SameSite=Lax; Domain=narli-digital\.de/);
  assert.equal(first.headers.get("X-Studio-Left"), "2");
  const edit = { mode: "edit", html: "<h1>Morgenkruste</h1>", instruction: "Mach es grün" };
  assert.equal((await call(request("/api/website-studio", { body: edit, cookie }))).headers.get("X-Studio-Left"), "1");
  assert.equal((await call(request("/api/website-studio", { body: edit, cookie }))).headers.get("X-Studio-Left"), "0");
  const locked = await call(request("/api/website-studio", { body: edit, cookie }));
  assert.equal(locked.status, 402);
  assert.deepEqual(await locked.json(), { error: "locked" });

  const failing = setup({ ai: { run: async () => { throw new Error("down"); } } });
  const failed = await failing.call(request("/api/website-studio", { body: create }));
  assert.equal(failed.status, 502);
  const view = await (await failing.call(request("/api/website-studio/project", { method: "GET", cookie: cookieOf(failed) }))).json();
  assert.equal(view.project.prompts, 0);
  assert.equal(view.project.left, FREE_PROMPTS);
});

test("free prompts are also limited per IP address and day; without payment set up there is no project limit", async () => {
  const { call } = setup({ today: (name) => !name.startsWith("studio-free:") });
  const refused = await call(request("/api/website-studio", { body: create }));
  assert.equal(refused.status, 402);
  assert.deepEqual(await refused.json(), { error: "free_ip" });

  const open = setup({ paywall: false });
  let cookie = "";
  for (let i = 0; i < FREE_PROMPTS + 2; i += 1) {
    const response = await open.call(request("/api/website-studio", { body: create, cookie }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("X-Studio-Left"), null);
    cookie = cookie || cookieOf(response);
  }
});

test("a single-use invitation grants ten steps, without lifting the ordinary IP or project limit", async () => {
  const { call, desk, mails } = setup({ today: (name) => !name.startsWith("studio-free:") });
  const code = randomBytes(24).toString("hex");
  await desk.stub.createStudioInvite({ hash: await sha256Hex(code), expiresAt: Date.now() + 60_000 });
  const invitation = (cookie) => request("/api/website-studio/invite", { body: { code }, cookie });

  const response = await call(invitation());
  assert.equal(response.status, 200);
  const cookie = cookieOf(response);
  const initial = await response.json();
  assert.equal(initial.project.left, INVITE_PROMPTS);
  assert.equal(initial.project.free, INVITE_PROMPTS);
  assert.equal(initial.project.paid, false);
  assert.equal(initial.offer.free, FREE_PROMPTS);
  assert.equal((await call(invitation())).status, 404);
  assert.equal((await (await call(invitation(cookie))).json()).project.ref, initial.project.ref);

  for (let used = 1; used <= INVITE_PROMPTS; used++) {
    const step = await call(request("/api/website-studio", { body: create, cookie }));
    assert.equal(step.status, 200);
    await step.text();
    assert.equal(step.headers.get("X-Studio-Left"), String(INVITE_PROMPTS - used));
  }
  const blocked = await call(request("/api/website-studio", { body: create, cookie }));
  assert.equal(blocked.status, 402);
  assert.deepEqual(await blocked.json(), { error: "locked" });

  const view = await (await call(request("/api/website-studio/project", { method: "GET", cookie }))).json();
  assert.equal(view.project.prompts, INVITE_PROMPTS);
  assert.equal(view.project.left, 0);
  assert.equal((await (await call(invitation(cookie))).json()).project.left, 0);
  assert.equal((await call(request("/api/website-studio", { body: create }))).status, 402, "regular IP quota remains in effect");
  assert.equal(desk.calls.filter(([kind, name]) => kind === "day" && name === "studio-ai").length, INVITE_PROMPTS);
  assert.equal(mails.length, 0);
});

test("expired invitations cannot be redeemed and valid invitations open separate projects", async () => {
  const { call, desk } = setup();
  async function activate(expiresAt, cookie) {
    const code = randomBytes(24).toString("hex");
    await desk.stub.createStudioInvite({ hash: await sha256Hex(code), expiresAt });
    return call(request("/api/website-studio/invite", { body: { code }, cookie }));
  }
  assert.equal((await activate(Date.now() - 1)).status, 404);
  const first = await activate(Date.now() + 60_000);
  const second = await activate(Date.now() + 60_000, cookieOf(first));
  assert.notEqual(cookieOf(first), cookieOf(second));
  for (const response of [first, second]) {
    assert.equal((await response.json()).project.left, INVITE_PROMPTS);
  }
});

test("an invalid or empty save cannot erase the last usable version", async () => {
  const { call } = setup();
  const response = await call(request("/api/website-studio", { body: create }));
  await response.text();
  const cookie = cookieOf(response);
  const path = "/api/website-studio/project";
  const put = versions => call(request(path, { method: "PUT", body: { state: { versions } }, cookie }));
  const first = { html: "<h1>Erste Version</h1>", label: "v1" };
  assert.equal((await put([first])).status, 200);
  for (const invalid of [[], [first, { html: "x".repeat(61000) }], [{ html: " " }]]) {
    assert.equal((await put(invalid)).status, 422);
  }
  const { project } = await (await call(request(path, { method: "GET", cookie }))).json();
  assert.deepEqual(project.state.versions, [first]);
});

test("keeps the work on the server, cleaned, and gives it back", async () => {
  const { call } = setup();
  const cookie = cookieOf(await call(request("/api/website-studio", { body: create })));
  const state = {
    versions: [{ html: "<h1 onclick=\"x()\">Morgenkruste</h1><script>bad()</script>", label: "Erster Entwurf" }],
    current: 5,
    chat: [{ role: "user", text: "Bäckerei" }, { role: "hacker", text: "x" }],
    brief: "Bäckerei",
  };
  assert.equal((await call(request("/api/website-studio/project", { method: "PUT", body: { state }, cookie }))).status, 200);
  const { project, offer } = await (await call(request("/api/website-studio/project", { method: "GET", cookie }))).json();
  assert.equal(project.state.versions[0].html, "<h1>Morgenkruste</h1>");
  assert.equal(project.state.current, 0);
  assert.deepEqual(project.state.chat, [{ role: "user", text: "Bäckerei" }]);
  assert.equal(project.paid, false);
  assert.equal(project.link, null);
  assert.deepEqual(offer, { paywall: true, free: FREE_PROMPTS, paidPrompts: PAID_PROMPTS });
  assert.equal((await call(request("/api/website-studio/project", { method: "PUT", body: { state }, cookie, from: "https://evil.example" }))).status, 403);
  assert.equal(cleanState(null), null);
});

test("checkout needs both consents and makes a Stripe session with the price list, VAT and the project", async (t) => {
  const { call, desk } = setup();
  const sent = [];
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    sent.push({ url: String(url), method: init.method, body: init.body ? decodeURIComponent(init.body) : "" });
    if (String(url).includes("/tax_rates") && init.method === "GET") return Response.json({ data: [] });
    if (String(url).endsWith("/tax_rates")) return Response.json({ id: "txr_19" });
    return Response.json({ id: "cs_test_session1234", url: "https://checkout.stripe.com/c/pay/cs_test_session1234" });
  });
  const project = cookieOf(await call(request("/api/website-studio", { body: create })));
  const noConsent = await call(request("/api/website-studio/checkout", { body: { plan: "diy", terms: true }, cookie: project }));
  assert.equal(noConsent.status, 422);
  const signedOut = await call(request("/api/website-studio/checkout", { body: { plan: "diy", terms: true, start: true }, cookie: project }));
  assert.equal(signedOut.status, 401, "ordering needs an account");
  assert.deepEqual(await signedOut.json(), { error: "signed_out" });
  assert.equal(sent.length, 0);

  const cookie = `${project}; ${await signInAs(desk)}`;
  const ok = await call(request("/api/website-studio/checkout", { body: { plan: "diy", terms: true, start: true }, cookie }));
  assert.deepEqual(await ok.json(), { url: "https://checkout.stripe.com/c/pay/cs_test_session1234" });
  const created = sent.find((s) => s.url.endsWith("/checkout/sessions")).body;
  const projectId = parseProjectToken(project.split("=")[1]).id;
  for (const part of [
    "mode=payment", "line_items[0][price_data][unit_amount]=3990", "line_items[0][price_data][currency]=eur",
    "line_items[0][tax_rates][0]=txr_19", `client_reference_id=${projectId}`, "metadata[app]=narli-studio", "metadata[plan]=diy",
    "invoice_creation[enabled]=true", "customer_email=kunde@example.com", "success_url=https://www.narli-digital.de/website-studio?checkout=success&session_id={CHECKOUT_SESSION_ID}",
  ]) assert.ok(created.includes(part), part);
  assert.ok(sent.some((s) => s.url.endsWith("/tax_rates") && s.body.includes("percentage=19") && s.body.includes("inclusive=true")));

  sent.length = 0;
  await call(request("/api/website-studio/checkout", { body: { plan: "service", social: true, terms: true, start: true }, cookie }));
  const withSocial = sent.find((s) => s.url.endsWith("/checkout/sessions")).body;
  for (const part of [
    "mode=subscription", "line_items[0][price_data][unit_amount]=8990", "line_items[1][price_data][unit_amount]=2990",
    "line_items[1][price_data][recurring][interval]=month", "line_items[2][price_data][unit_amount]=2000", "subscription_data[metadata][social]=start",
  ]) assert.ok(withSocial.includes(part), part);
  assert.equal(sent.some((s) => s.url.includes("/tax_rates")), false, "the tax rate is kept after the first time");
  assert.deepEqual(studioAccountProjects(desk.sql, "kunde@example.com").map((p) => p.id), [projectId], "the order is saved under the account");

  // A project saved under another address is not ordered with this one.
  const other = `${project}; ${await signInAs(desk, "jemand@example.com")}`;
  const refused = await call(request("/api/website-studio/checkout", { body: { plan: "diy", terms: true, start: true }, cookie: other }));
  assert.equal(refused.status, 409);
  assert.deepEqual(await refused.json(), { error: "other_account" });
});

test("webhook: only signed events of our app with the right amount; marks paid once and tells the owner", async () => {
  const { call, mails } = setup();
  const first = await call(request("/api/website-studio", { body: create }));
  const cookie = cookieOf(first);
  const id = parseProjectToken(cookie.split("=")[1]).id;
  const status = async () => (await (await call(request("/api/website-studio/project", { method: "GET", cookie }))).json()).project;

  assert.equal((await webhook(call, { type: "checkout.session.completed", data: { object: session(id) } }, "whsec_wrong")).status, 400);
  await webhook(call, { type: "checkout.session.completed", data: { object: session(id, { metadata: { app: "bildoria", project: id, plan: "diy" } }) } });
  await webhook(call, { type: "checkout.session.completed", data: { object: session(id, { amount_total: 100 }) } });
  await webhook(call, { type: "checkout.session.completed", data: { object: session(id, { payment_status: "unpaid" }) } });
  assert.equal((await status()).paid, false);

  const ok = await webhook(call, { type: "checkout.session.completed", data: { object: session(id) } });
  assert.equal(ok.status, 200);
  await webhook(call, { type: "checkout.session.completed", data: { object: session(id) } });
  const paid = await status();
  assert.equal(paid.paid, true);
  assert.equal(paid.plan, "diy");
  assert.equal(paid.email, "kunde@example.com");
  assert.equal(paid.left, FREE_PROMPTS + PAID_PROMPTS - 1);
  assert.match(paid.link, new RegExp(`/website-studio\\?projekt=${id}\\.[0-9a-f]{48}$`));
  assert.equal(mails.length, 2, "one e-mail to us and one to the customer for one order");
  const text = (mail) => Buffer.from(mail.raw.split("\r\n\r\n")[1].replace(/\r\n/g, ""), "base64").toString();
  const raw = text(mails.find((m) => m.to === "owner@example.com"));
  assert.match(raw, /Paket: Selbst gestalten/);
  const confirmation = mails.find((m) => m.to === "kunde@example.com");
  assert.ok(confirmation, "the customer gets an order confirmation");
  const body = text(confirmation);
  for (const part of ["Paket: Website-Studio: Selbst gestalten", "Bezahlt: 39,90 €", "https://www.narli-digital.de/kundenbereich", "49,90 €", "Veröffentlichen lassen"]) assert.ok(body.includes(part), part);
  assert.match(raw, /39,90 €/);

  // Paid: more prompts than the free ones.
  const edit = { mode: "edit", html: "<h1>x</h1>", instruction: "grün" };
  for (let i = 0; i < FREE_PROMPTS; i += 1) assert.equal((await call(request("/api/website-studio", { body: edit, cookie }))).status, 200);

  await webhook(call, { type: "charge.refunded", data: { object: { refunded: true, payment_intent: "pi_123" } } });
  assert.equal((await status()).status, "refunded");
});

test("back from Stripe before the webhook: the project page asks Stripe for the session", async (t) => {
  const { call } = setup();
  const cookie = cookieOf(await call(request("/api/website-studio", { body: create })));
  const id = parseProjectToken(cookie.split("=")[1]).id;
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.match(String(url), /\/v1\/checkout\/sessions\/cs_test_a1b2c3d4e5f6$/);
    return Response.json(session(id, { amount_total: orderTotal("service", true), metadata: { app: "narli-studio", project: id, plan: "service", social: "start" }, subscription: "sub_1", payment_intent: null }));
  });
  const { project } = await (await call(request("/api/website-studio/project?checkout=success&session_id=cs_test_a1b2c3d4e5f6", { method: "GET", cookie }))).json();
  assert.equal(project.paid, true);
  assert.equal(project.plan, "service");
  assert.equal(project.social, "start");
  assert.equal(project.purchase, undefined);
});

test("purchase analytics require the project's verified live Checkout session", async () => {
  const { call } = setup();
  const cookie = cookieOf(await call(request("/api/website-studio", { body: create })));
  const { id } = parseProjectToken(cookie.split("=")[1]);
  const sessionId = "cs_live_a1b2c3d4e5f6";
  const get = async (query = "") => {
    const response = await call(request("/api/website-studio/project" + query, { method: "GET", cookie }));
    return (await response.json()).project;
  };
  assert.equal((await get()).purchase, undefined);
  const paid = session(id, { id: sessionId });
  assert.equal((await webhook(call, { type: "checkout.session.completed", data: { object: paid } })).status, 200);
  assert.equal((await get()).purchase, undefined);
  assert.equal((await get("?session_id=cs_live_wrong999999")).purchase, undefined);
  const expected = { cents: 3990, transactionId: "studio-" + (await sha256Hex(sessionId)).slice(0, 32) };
  assert.deepEqual((await get("?session_id=" + sessionId)).purchase, expected);
  assert.deepEqual((await get("?session_id=" + sessionId)).purchase, expected);
  await webhook(call, { type: "charge.refunded", data: { object: { refunded: true, payment_intent: "pi_123" } } });
  assert.equal((await get("?session_id=" + sessionId)).purchase, undefined);
});

test("details after payment only for paid projects; a project link opens the project on another device", async () => {
  const { call, desk, mails } = setup();
  const cookie = cookieOf(await call(request("/api/website-studio", { body: create })));
  const token = parseProjectToken(cookie.split("=")[1]);
  const details = { name: "Anna Krume", email: "Anna@Example.com", company: "Morgenkruste", domain: "morgenkruste.de", message: "Bitte Fotos einbauen", channels: ["Instagram", "MySpace"] };
  assert.equal((await call(request("/api/website-studio/handoff", { body: details, cookie }))).status, 402);
  await desk.stub.markStudioPaid(token.id, { plan: "service", social: "start", email: "anna@example.com", amount: orderTotal("service", true), checkoutId: "cs_x" });
  assert.equal((await call(request("/api/website-studio/handoff", { body: { ...details, email: "kein-mail" }, cookie }))).status, 422);
  assert.equal((await call(request("/api/website-studio/handoff", { body: details, cookie }))).status, 200);
  const order = await desk.stub.studioOrder(token.id);
  assert.equal(order.status, "submitted");
  assert.deepEqual(order.handoff.channels, ["Instagram"]);
  assert.equal(order.handoff.email, "anna@example.com");
  assert.match(Buffer.from(mails.at(-1).raw.split("\r\n\r\n")[1].replace(/\r\n/g, ""), "base64").toString(), /Domain: morgenkruste\.de/);

  const claimed = await call(request("/api/website-studio/project/claim", { body: { token: `${token.id}.${token.key}` } }));
  assert.equal(claimed.status, 200);
  assert.equal(cookieOf(claimed), cookie);
  assert.equal((await claimed.json()).project.handoffSent, true);
  assert.equal((await call(request("/api/website-studio/project/claim", { body: { token: `${token.id}.${"0".repeat(48)}` } }))).status, 404);
});

test("signatures, form encoding, details and prices", async () => {
  const payload = '{"id":"evt_1"}';
  assert.equal(await verifyStripeSignature(payload, signed(payload), WEBHOOK_SECRET), true);
  assert.equal(await verifyStripeSignature(payload, signed(payload, WEBHOOK_SECRET, Math.floor(Date.now() / 1000) - 3600), WEBHOOK_SECRET), false);
  assert.equal(await verifyStripeSignature(`${payload} `, signed(payload), WEBHOOK_SECRET), false);
  assert.deepEqual(encodeForm({ a: [{ b: 1 }], c: { d: "x y" } }).map(decodeURIComponent), ["a[0][b]=1", "c[d]=x y"]);
  assert.equal(cleanHandoff({ name: "A", email: "a@example.com" }).error, "name");
  assert.equal(orderTotal("diy", true), 3990 + 4990);
  assert.equal(SOCIAL_START.setupCents + SOCIAL_START.monthlyCents, 4990);

  // The studio page shows the same prices as the price list Stripe charges.
  const page = readFileSync(new URL("../../../website-studio.html", import.meta.url), "utf8");
  for (const cents of [PLANS.diy.cents, PLANS.service.cents, 4990, SOCIAL_START.monthlyCents]) {
    assert.ok(page.includes(`${(cents / 100).toFixed(2).replace(".", ",")} €`), `price ${cents} on the page`);
  }
});

test("cancelling: the form ends the subscription at the end of the month in Stripe and confirms by e-mail", async (t) => {
  const { call, desk, mails } = setup();
  const cookie = cookieOf(await call(request("/api/website-studio", { body: create })));
  const { id } = parseProjectToken(cookie.split("=")[1]);
  await desk.stub.markStudioPaid(id, { plan: "diy", social: "start", email: "Anna@Example.com", amount: orderTotal("diy", true), checkoutId: "cs_x", subscription: "sub_42" });
  const sent = [];
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    sent.push({ url: String(url), method: init.method, body: init.body ? decodeURIComponent(init.body) : "" });
    return Response.json({ id: "sub_42", cancel_at_period_end: true });
  });
  const form = { type: "kuendigung", name: "Anna Krume", email: "anna@example.com", contract: "Social Media Start", kind: "ordentlich", when: "next" };

  assert.equal((await call(request("/api/website-studio/cancel", { body: { ...form, email: "kein-mail" } }))).status, 422);
  assert.equal((await call(request("/api/website-studio/cancel", { body: { ...form, kind: "ausserordentlich" } }))).status, 422, "a reason is needed");
  assert.equal((await call(request("/api/website-studio/cancel", { body: form, from: "https://evil.example" }))).status, 403);

  const ok = await call(request("/api/website-studio/cancel", { body: form }));
  assert.equal(ok.status, 200);
  const answer = await ok.json();
  assert.equal(answer.ok, true);
  assert.equal(answer.confirmed, true);
  assert.ok(answer.received.length > 8);
  assert.deepEqual(sent.map((s) => [s.method, s.url.replace("https://api.stripe.com/v1/", "")]), [["POST", "subscriptions/sub_42"]]);
  assert.equal(sent[0].body, "cancel_at_period_end=true");
  assert.equal((await desk.stub.studioOrder(id)).socialStatus, "ending");

  const text = (mail) => Buffer.from(mail.raw.split("\r\n\r\n")[1].replace(/\r\n/g, ""), "base64").toString();
  const owner = mails.find((m) => m.to === "owner@example.com" && /Kündigung/.test(text(m)));
  const customer = mails.find((m) => m.to === "anna@example.com");
  assert.ok(owner && customer);
  assert.match(text(owner), /davon in Stripe zum Monatsende gekündigt: 1/);
  assert.match(text(customer), /wir haben Ihre Kündigung erhalten/);
  assert.equal((await call(request("/api/website-studio/cancel", { body: { ...form, contract: "" } }))).status, 422, "the contract is needed");
  assert.match(text(customer), /zum nächstmöglichen Zeitpunkt/);

  // Nothing to match: still received and confirmed, the owner sorts it out by hand.
  sent.length = 0;
  const other = await call(request("/api/website-studio/cancel", { body: { ...form, email: "fremd@example.com", when: "2027-01-31" } }));
  assert.equal(other.status, 200);
  assert.equal(sent.length, 0);
  assert.match(text(mails.at(-1)), /zum 31\.01\.2027/);
  assert.match(text(mails.find((m) => m.to === "owner@example.com" && /fremd@example\.com/.test(text(m)))), /von Hand zuordnen/);

  // A withdrawal: confirmed with the order date; the owner is told to refund.
  const withdrawn = await call(request("/api/website-studio/cancel", { body: { type: "widerruf", name: "Bea Bauer", email: "bea@example.com", contract: "Wir gestalten für Sie", ordered: "2026-12-01" } }));
  assert.equal(withdrawn.status, 200);
  const confirmation = text(mails.find((m) => m.to === "bea@example.com"));
  assert.match(confirmation, /wir haben Ihren Widerruf erhalten/);
  assert.match(confirmation, /Bestellt am: 01\.12\.2026/);
  assert.match(confirmation, /binnen 14 Tagen/);
  assert.match(text(mails.find((m) => m.to === "owner@example.com" && /bea@example\.com/.test(text(m)))), /Zahlung in Stripe innerhalb von 14 Tagen erstatten/);
});

test("free projects are deleted after 90 days, paid ones stay", async () => {
  const { sql } = fakeDesk();
  const old = Date.now() - 91 * 86_400_000;
  createStudioProject(sql, { id: "a1b2c3-000000000001", key: "1".repeat(48), now: old });
  createStudioProject(sql, { id: "a1b2c3-000000000002", key: "2".repeat(48), now: old });
  markStudioPaid(sql, "a1b2c3-000000000002", { plan: "diy", social: "", email: "", amount: 3990, checkoutId: "cs", now: old });
  assert.equal(cleanStudioProjects(sql), 1);
  assert.equal(studioProject(sql, "a1b2c3-000000000001", "1".repeat(48)), null);
  assert.equal(studioProject(sql, "a1b2c3-000000000002", "2".repeat(48)).status, "paid");
});

test("admin numbers: trials per period, AI steps, used-up free steps, payments; the latest free trials with their brief", async () => {
  const { sql } = fakeDesk();
  const now = Date.now();
  const day = 86_400_000;
  const make = (n, age, prompts) => {
    const id = `a1b2c3-00000000000${n}`, key = String(n).repeat(48);
    createStudioProject(sql, { id, key, now: now - age });
    for (let i = 0; i < prompts; i++) useStudioPrompt(sql, id, key, { free: FREE_PROMPTS, paid: PAID_PROMPTS, now: now - age });
    return { id, key };
  };
  const a = make(1, 2 * 3_600_000, 3);
  make(2, 3 * day, 1);
  const c = make(3, 20 * day, 2);
  make(4, 60 * day, 0);
  markStudioPaid(sql, c.id, { plan: "diy", social: "", email: "", amount: 3990, checkoutId: "cs", now: now - 20 * day });
  saveStudioState(sql, a.id, a.key, JSON.stringify({ versions: [{ html: "<p>x</p>", label: "Entwurf" }], current: 0, chat: [], brief: "Bäckerei in Potsdam" }), now - 3_600_000);
  const inviteHash = "ab".repeat(32);
  const inviteProject = { id: "a1b2c3-000000000005", key: "5".repeat(48) };
  createStudioInvite(sql, { hash: inviteHash, expiresAt: now + day });
  createStudioInvite(sql, { hash: "cd".repeat(32), expiresAt: now + day });
  redeemStudioInvite(sql, { hash: inviteHash, token: inviteProject, now: now - 3_600_000 });

  assert.deepEqual(studioStats(sql, { free: FREE_PROMPTS, now }), {
    projects: 5, prompts: 6, locked: 1, paid: 1, saved: 0, openOrders: 1, invited: 1,
    day: 2, week: 3, month: 4, dayInvited: 1, dayDrafts: 1,
    keepDays: 90, accounts: 0, accountsGoogle: 0, accountsPassword: 0, accountsWeek: 0,
  });
  const trials = studioTrials(sql);
  assert.deepEqual(trials.map((t) => t.id), [inviteProject.id, a.id, "a1b2c3-000000000002", "a1b2c3-000000000004"]);
  assert.deepEqual([trials[0].invited, trials[0].prompts, trials[0].versions], [true, 0, 0]);
  assert.equal(trials[1].brief, "Bäckerei in Potsdam");
  assert.equal(trials[1].versions, 1);
  assert.equal(trials[1].prompts, 3);
  assert.deepEqual([trials[2].brief, trials[2].versions], ["", 0]);
  assert.deepEqual(studioStats(fakeDesk().sql), {
    projects: 0, prompts: 0, locked: 0, paid: 0, saved: 0, openOrders: 0, invited: 0,
    day: 0, week: 0, month: 0, dayInvited: 0, dayDrafts: 0,
    keepDays: 90, accounts: 0, accountsGoogle: 0, accountsPassword: 0, accountsWeek: 0,
  });

  // the admin page's script (studio-admin.js imports cloudflare: modules, so it is read as text here) still parses
  const source = readFileSync(new URL("../src/studio-admin.js", import.meta.url), "utf8");
  const literal = source.slice(source.indexOf("const SCRIPT = `") + 16, source.indexOf("`;", source.indexOf("const SCRIPT = `")));
  const script = new Function("return `" + literal + "`;")();
  assert.doesNotThrow(() => new Function(script));
  assert.match(script, /Davetle başlayan/);
  assert.match(script, /Son 24 saatte başlayan projeler/);
});

test("admin counts exclude Stripe test payments from sales and open orders, not project activity", () => {
  const { sql } = fakeDesk();
  const now = Date.now();
  const test = { id: "a1b2c3-000000000001", key: "1".repeat(48) };
  const live = { id: "a1b2c3-000000000002", key: "2".repeat(48) };
  for (const project of [test, live]) createStudioProject(sql, { ...project, now });
  useStudioPrompt(sql, test.id, test.key, { free: FREE_PROMPTS, paid: PAID_PROMPTS, now });
  const before = studioStats(sql, { now });
  const order = { plan: "diy", social: "", email: "kunde@example.com", amount: 3990, now };
  markStudioPaid(sql, test.id, { ...order, checkoutId: "cs_test_checkout123" });
  assert.deepEqual(studioStats(sql, { now }), before);
  markStudioPaid(sql, live.id, { ...order, checkoutId: "cs_live_checkout123" });
  assert.deepEqual(studioStats(sql, { now }), { ...before, paid: 1, openOrders: 1 });
  assert.equal(studioProject(sql, test.id, test.key).status, "paid");
  // A legacy order with no checkout information still counts.
  sql.exec("UPDATE projects SET checkout = '' WHERE id = ?", live.id);
  assert.deepEqual(studioStats(sql, { now }), { ...before, paid: 1, openOrders: 1 });
});

test("sign-in by e-mail link: saves the projects, opens them on another device, signs out", async () => {
  const { call, desk, env, mails } = setup();
  const mailText = (mail) => Buffer.from(mail.raw.split("\r\n\r\n")[1].replace(/\r\n/g, ""), "base64").toString();
  const setCookie = (response, name) => response.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))?.split(";")[0];
  const accountOf = async (cookie) => (await (await call(request("/api/website-studio/account", { method: "GET", cookie }))).json()).account;

  // Device A: a draft, then "Projekt speichern"
  const cookieA = cookieOf(await call(request("/api/website-studio", { body: create })));
  const projectA = parseProjectToken(cookieA.split("=")[1]);
  assert.equal((await call(request("/api/website-studio/login", { body: { email: "kein-mail" }, cookie: cookieA }))).status, 422);
  assert.equal((await call(request("/api/website-studio/login", { body: { email: "anna@example.com" }, from: "https://evil.example" }))).status, 403);
  const asked = await call(request("/api/website-studio/login", { body: { email: " Anna@Example.com " }, cookie: cookieA }));
  assert.deepEqual(await asked.json(), { ok: true, minutes: 30 });
  const mail = mails.at(-1);
  assert.equal(mail.to, "anna@example.com");
  assert.match(mailText(mail), /gilt 30 Minuten und nur einmal/);
  const link = mailText(mail).match(/https:\/\/www\.narli-digital\.de\/website-studio#anmelden=([0-9a-f]{48})/)[1];
  assert.equal(await accountOf(cookieA), null);

  // Device B (no cookies) opens the link: signed in, device A's project opens
  const confirmed = await call(request("/api/website-studio/login/confirm", { body: { token: link } }));
  assert.equal(confirmed.status, 200);
  const session = setCookie(confirmed, "nd_studio_konto");
  assert.match(confirmed.headers.getSetCookie().find((c) => c.startsWith("nd_studio_konto=")), /Path=\/api\/website-studio; Max-Age=15552000; HttpOnly; Secure; SameSite=Lax; Domain=narli-digital\.de/);
  assert.equal(setCookie(confirmed, "nd_studio"), cookieA);
  const data = await confirmed.json();
  assert.equal(data.account.email, "anna@example.com");
  assert.deepEqual(data.account.projects.map((p) => [p.id, p.current, p.paid]), [[projectA.id, true, false]]);
  assert.equal(JSON.stringify(data.account).includes(projectA.key), false);
  assert.equal(data.project.prompts, 1);
  assert.equal((await call(request("/api/website-studio/login/confirm", { body: { token: link } }))).status, 410);
  assert.equal((await call(request("/api/website-studio/login/confirm", { body: { token: "0".repeat(48) } }))).status, 410);

  // Signed in on device C: a new project is saved under the address right away; a paid one ordered with it shows too
  const cookieC = cookieOf(await call(request("/api/website-studio", { body: create, cookie: session })));
  const projectC = parseProjectToken(cookieC.split("=")[1]);
  const cookieD = cookieOf(await call(request("/api/website-studio", { body: create })));
  const projectD = parseProjectToken(cookieD.split("=")[1]);
  await desk.stub.markStudioPaid(projectD.id, { plan: "diy", social: "", email: "Anna@example.com", amount: 3990, checkoutId: "cs_d" });
  const listed = await accountOf(`${session}; ${cookieC}`);
  assert.deepEqual(listed.projects.map((p) => p.id).sort(), [projectA.id, projectC.id, projectD.id].sort());
  assert.equal(listed.projects.find((p) => p.current).id, projectC.id);
  assert.equal(listed.projects.find((p) => p.id === projectD.id).paid, true);

  // Opening another of the address's projects on this device; never one of someone else
  const open = await call(request("/api/website-studio/account/open", { body: { id: projectD.id }, cookie: `${session}; ${cookieC}` }));
  assert.equal(open.status, 200);
  assert.equal(setCookie(open, "nd_studio"), cookieD);
  assert.equal((await open.json()).project.paid, true);
  const stranger = cookieOf(await call(request("/api/website-studio", { body: create })));
  assert.equal((await call(request("/api/website-studio/account/open", { body: { id: parseProjectToken(stranger.split("=")[1]).id }, cookie: session }))).status, 404);
  assert.equal((await call(request("/api/website-studio/account/open", { body: { id: projectA.id } }))).status, 401);
  // a project saved under another address stays there
  assert.equal(await desk.stub.attachStudioProject(projectA.id, "mallory@example.com"), false);

  // Signing out ends the session and forgets the project in this browser
  const out = await call(request("/api/website-studio/logout", { body: {}, cookie: `${session}; ${cookieD}` }));
  assert.match(out.headers.getSetCookie().join("\n"), /nd_studio_konto=; Path=\/api\/website-studio; Max-Age=0/);
  assert.match(out.headers.getSetCookie().join("\n"), /nd_studio=; Path=\/; Max-Age=0/);
  assert.equal(await accountOf(session), null);
  assert.equal((await desk.stub.studioStats()).saved, 2);

  // When Cloudflare refuses the e-mail, the visitor is told so
  env.MAIL = { send: async () => { throw new Error("destination address not verified"); } };
  assert.deepEqual(await (await call(request("/api/website-studio/login", { body: { email: "bea@example.com" } }))).json(), { error: "mail" });
});

test("sign-in links and sessions expire; deleted free projects lose their address", async () => {
  const { sql } = fakeDesk();
  const now = Date.now();
  saveStudioLogin(sql, { hash: "h1", kind: "link", email: "a@example.com", expiresAt: now - 1 });
  saveStudioLogin(sql, { hash: "h2", kind: "session", email: "a@example.com", expiresAt: now + 1000 });
  assert.equal(useStudioLink(sql, "h1", now), null);
  assert.equal(studioSessionEmail(sql, "h2", now), "a@example.com");
  assert.equal(studioSessionEmail(sql, "h2", now + 2000), null);
  assert.equal(useStudioLink(sql, "h2", now), null);
  createStudioProject(sql, { id: "a1b2c3-000000000009", key: "9".repeat(48), now: now - 91 * 86_400_000 });
  assert.equal(attachStudioProject(sql, "a1b2c3-000000000009", "a@example.com", { key: "8".repeat(48) }), false);
  assert.equal(attachStudioProject(sql, "a1b2c3-000000000009", "a@example.com", { key: "9".repeat(48), now: now - 91 * 86_400_000 }), true);
  cleanStudioProjects(sql, now + 2000);
  assert.deepEqual(studioAccountProjects(sql, "a@example.com"), []);
  assert.equal(sql.exec("SELECT COUNT(*) AS n FROM studio_owners").toArray()[0].n, 0);
  assert.equal(sql.exec("SELECT COUNT(*) AS n FROM studio_logins").toArray()[0].n, 0);
});

test("accounts with a password: register, sign in, wrong password, change it; a link proves the address", async () => {
  const { call, mails } = setup();
  const setCookie = (response, name) => response.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))?.split(";")[0];
  const cookieA = cookieOf(await call(request("/api/website-studio", { body: create })));
  const projectA = parseProjectToken(cookieA.split("=")[1]);

  assert.deepEqual(await (await call(request("/api/website-studio/register", { body: { email: "anna@example.com", password: "kurz" } }))).json(), { error: "password" });
  assert.equal((await call(request("/api/website-studio/register", { body: { email: "anna@example.com", password: "richtig-lang" }, from: "https://evil.example" }))).status, 403);
  const registered = await call(request("/api/website-studio/register", { body: { email: " Anna@Example.com", password: "richtig-lang" }, cookie: cookieA }));
  assert.equal(registered.status, 200);
  const data = await registered.json();
  assert.equal(data.account.email, "anna@example.com");
  assert.equal(data.account.hasPassword, true);
  assert.deepEqual(data.account.projects.map((p) => [p.id, p.current]), [[projectA.id, true]]);
  assert.equal(data.methods.google, false);
  assert.ok(setCookie(registered, "nd_studio_konto"));
  assert.equal((await call(request("/api/website-studio/register", { body: { email: "anna@example.com", password: "noch-ein-anderes" } }))).status, 409);

  // Another device: wrong password, then the right one
  assert.deepEqual(await (await call(request("/api/website-studio/password-login", { body: { email: "anna@example.com", password: "falsch-falsch" } }))).json(), { error: "wrong" });
  assert.equal((await call(request("/api/website-studio/password-login", { body: { email: "niemand@example.com", password: "richtig-lang" } }))).status, 401);
  const signedIn = await call(request("/api/website-studio/password-login", { body: { email: "anna@example.com", password: "richtig-lang" } }));
  assert.equal(signedIn.status, 200);
  assert.equal(setCookie(signedIn, "nd_studio"), cookieA);
  const session = setCookie(signedIn, "nd_studio_konto");

  // Change the password while signed in
  assert.equal((await call(request("/api/website-studio/password", { body: { password: "ganz-neu-123" } }))).status, 401);
  assert.equal((await call(request("/api/website-studio/password", { body: { password: "ganz-neu-123" }, cookie: session }))).status, 200);
  assert.equal((await call(request("/api/website-studio/password-login", { body: { email: "anna@example.com", password: "richtig-lang" } }))).status, 401);
  assert.equal((await call(request("/api/website-studio/password-login", { body: { email: "anna@example.com", password: "ganz-neu-123" } }))).status, 200);

  // The real owner of the address proves it with a link: the unproven password and its sessions are gone
  await call(request("/api/website-studio/login", { body: { email: "anna@example.com" } }));
  const token = Buffer.from(mails.at(-1).raw.split("\r\n\r\n")[1].replace(/\r\n/g, ""), "base64").toString().match(/#anmelden=([0-9a-f]{48})/)[1];
  const proven = await (await call(request("/api/website-studio/login/confirm", { body: { token } }))).json();
  assert.equal(proven.passwordCleared, true);
  assert.equal(proven.accountCreated, false);
  assert.equal(proven.account.hasPassword, false);
  assert.equal((await (await call(request("/api/website-studio/account", { method: "GET", cookie: session }))).json()).account, null);
  assert.equal((await call(request("/api/website-studio/password-login", { body: { email: "anna@example.com", password: "ganz-neu-123" } }))).status, 401);
});

test("paid projects ordered with an address show only once the address is proven", async () => {
  const { call, desk } = setup();
  const cookieD = cookieOf(await call(request("/api/website-studio", { body: create })));
  await desk.stub.markStudioPaid(parseProjectToken(cookieD.split("=")[1]).id, { plan: "diy", social: "", email: "bea@example.com", amount: 3990, checkoutId: "cs_b" });
  const squatter = await (await call(request("/api/website-studio/register", { body: { email: "bea@example.com", password: "nicht-meins-1" } }))).json();
  assert.deepEqual(squatter.account.projects, []);
  await desk.stub.verifyStudioUser({ email: "bea@example.com" });
  assert.equal((await desk.stub.studioAccountProjects("bea@example.com")).length, 1);
});

test("Google sign-in: state cookie, code exchange, checked ID token, signed in and back to the studio", async (t) => {
  const { call, env, desk } = setup();
  env.GOOGLE_CLIENT_ID = "client-123.apps.googleusercontent.com";
  env.GOOGLE_CLIENT_SECRET = "secret-xyz";
  const methods = (await (await call(request("/api/website-studio/account", { method: "GET" }))).json()).methods;
  assert.equal(methods.google, true);

  const start = await call(request("/api/website-studio/google", { method: "GET", from: null }));
  assert.equal(start.status, 302);
  const to = new URL(start.headers.get("Location"));
  assert.equal(to.origin + to.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(to.searchParams.get("redirect_uri"), "https://www.narli-digital.de/api/website-studio/google/callback");
  assert.equal(to.searchParams.get("scope"), "openid email");
  const state = to.searchParams.get("state");
  const stateCookie = start.headers.getSetCookie()[0].split(";")[0];
  assert.equal(stateCookie, `nd_studio_google=${state}`);

  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  let claims = { iss: "https://accounts.google.com", aud: env.GOOGLE_CLIENT_ID, sub: "g-42", email: "Cem@Gmail.com", email_verified: true, nonce: state, exp: Math.floor(Date.now() / 1000) + 300 };
  const realFetch = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (input, init) => {
    sent.push([String(input), String(init?.body || "")]);
    return Response.json({ id_token: `h.${b64(claims)}.s` });
  };
  t.after(() => { globalThis.fetch = realFetch; });

  const cookieP = cookieOf(await call(request("/api/website-studio", { body: create })));
  const back = await call(request(`/api/website-studio/google/callback?code=abc&state=${state}`, { method: "GET", from: null, cookie: `${stateCookie}; ${cookieP}` }));
  assert.equal(back.status, 302);
  assert.equal(back.headers.get("Location"), "/website-studio#konto=google-neu");
  assert.match(sent[0][0], /^https:\/\/oauth2\.googleapis\.com\/token$/);
  assert.match(sent[0][1], /client_secret=secret-xyz/);
  const session = back.headers.getSetCookie().find((c) => c.startsWith("nd_studio_konto=")).split(";")[0];
  const account = (await (await call(request("/api/website-studio/account", { method: "GET", cookie: `${session}; ${cookieP}` }))).json()).account;
  assert.equal(account.email, "cem@gmail.com");
  assert.equal(account.google, true);
  assert.equal(account.projects.length, 1);

  // wrong state, a token for another app, an unverified address: back with an error
  const failed = async () => (await call(request(`/api/website-studio/google/callback?code=abc&state=${state}`, { method: "GET", from: null, cookie: stateCookie }))).headers.get("Location");
  assert.equal((await call(request(`/api/website-studio/google/callback?code=abc&state=${"0".repeat(48)}`, { method: "GET", from: null, cookie: stateCookie }))).headers.get("Location"), "/website-studio#konto=fehler");
  claims = { ...claims, aud: "other-app" };
  assert.equal(await failed(), "/website-studio#konto=fehler");
  claims = { ...claims, aud: env.GOOGLE_CLIENT_ID, email_verified: false };
  assert.equal(await failed(), "/website-studio#konto=fehler");
  // the same Google account with a changed Gmail address keeps its account
  claims = { ...claims, email_verified: true, email: "cem.neu@gmail.com" };
  const again = await call(request(`/api/website-studio/google/callback?code=abc&state=${state}`, { method: "GET", from: null, cookie: stateCookie }));
  const session2 = again.headers.getSetCookie().find((c) => c.startsWith("nd_studio_konto=")).split(";")[0];
  assert.equal(again.headers.get("Location"), "/website-studio#konto=google");
  assert.equal((await (await call(request("/api/website-studio/account", { method: "GET", cookie: session2 }))).json()).account.email, "cem@gmail.com");
  assert.deepEqual(await desk.stub.studioUserView("cem@gmail.com"), { hasPassword: false, google: true, verified: true });
});

test("passwords are stored salted with PBKDF2 and checked in constant form", async () => {
  const stored = await hashPassword("geheim-123");
  assert.match(stored, /^pbkdf2-sha256\$100000\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
  assert.notEqual(stored, await hashPassword("geheim-123"));
  assert.equal(await passwordMatches("geheim-123", stored), true);
  assert.equal(await passwordMatches("geheim-124", stored), false);
  assert.equal(await passwordMatches("geheim-123", "md5$x"), false);
});

test("admin stats count the accounts and list the latest", async () => {
  const sql = fakeDesk().sql;
  const now = Date.now();
  await registerStudioUser(sql, { email: "pw@example.com", password: "sicheres-passwort" });
  verifyStudioUser(sql, { email: "g@gmail.com", googleSub: "g-1" });
  verifyStudioUser(sql, { email: "link@example.com" });
  sql.exec("UPDATE studio_users SET created_at = ? WHERE email = ?", now - 10 * 86_400_000, "link@example.com");
  const s = studioStats(sql, { now });
  assert.deepEqual([s.accounts, s.accountsGoogle, s.accountsPassword, s.accountsWeek], [3, 1, 1, 2]);
  const list = studioAccounts(sql);
  assert.equal(list.length, 3);
  assert.equal(list.at(-1).email, "link@example.com");
  const byMail = Object.fromEntries(list.map((a) => [a.email, a]));
  assert.deepEqual([byMail["pw@example.com"].password, byMail["pw@example.com"].verified, byMail["pw@example.com"].google], [true, false, false]);
  assert.deepEqual([byMail["g@gmail.com"].google, byMail["g@gmail.com"].verified, byMail["g@gmail.com"].projects], [true, true, 0]);
  assert.equal(JSON.stringify(list).includes("pbkdf2"), false);
});

test("two tabs, one cookie: a tab may not save, prompt, pay or hand off into a project opened in another tab", async () => {
  const { call, desk } = setup();
  const first = await call(request("/api/website-studio", { body: create }));
  const cookieA = cookieOf(first);
  const a = parseProjectToken(cookieA.split("=")[1]);
  assert.equal(first.headers.get("X-Studio-Project"), a.id, "the AI answer names the project it was counted for");
  const cookieB = cookieOf(await call(request("/api/website-studio", { body: create })));
  const b = parseProjectToken(cookieB.split("=")[1]);
  assert.notEqual(a.id, b.id);
  const { project } = await (await call(request("/api/website-studio/project", { method: "GET", cookie: cookieB }))).json();
  assert.equal(project.ref, b.id);

  // The cookie now names B, but the tab still shows A.
  const state = { versions: [{ html: "<h1>Projekt A</h1>", label: "A" }], current: 0, chat: [], brief: "A" };
  const stale = { cookie: `${cookieB}; ${await signInAs(desk)}`, headers: { "X-Studio-Project": a.id } };
  const put = await call(request("/api/website-studio/project", { method: "PUT", body: { state }, ...stale }));
  assert.equal(put.status, 409);
  assert.deepEqual(await put.json(), { error: "other_project" });
  assert.equal((await call(request("/api/website-studio", { body: create, ...stale }))).status, 409);
  assert.equal((await call(request("/api/website-studio/checkout", { body: { plan: "diy", terms: true, start: true }, ...stale }))).status, 409);
  assert.equal((await call(request("/api/website-studio/handoff", { body: { name: "Anna", email: "a@example.com" }, ...stale }))).status, 409);
  const kept = (await (await call(request("/api/website-studio/project", { method: "GET", cookie: cookieB }))).json()).project;
  assert.equal(kept.state, null, "B was not overwritten");
  assert.equal(kept.prompts, 1, "and the refused AI step was not counted");

  // The right project, or a page from before the check (no header), still saves.
  assert.equal((await call(request("/api/website-studio/project", { method: "PUT", body: { state }, cookie: cookieB, headers: { "X-Studio-Project": b.id } }))).status, 200);
  assert.equal((await call(request("/api/website-studio/project", { method: "PUT", body: { state }, cookie: cookieB }))).status, 200);
});

test("the handed-over version is kept apart; later edits in the studio do not change it", async () => {
  const { call, desk } = setup();
  const cookie = cookieOf(await call(request("/api/website-studio", { body: create })));
  const token = parseProjectToken(cookie.split("=")[1]);
  const put = (versions, current) => call(request("/api/website-studio/project", { method: "PUT", body: { state: { versions, current, chat: [], brief: "" } }, cookie }));
  await put([{ html: "<h1>Eins</h1>", label: "Erster Entwurf" }, { html: "<h1>Zwei</h1>", label: "grün" }], 1);
  await desk.stub.markStudioPaid(token.id, { plan: "diy", social: "", email: "anna@example.com", amount: 3990, checkoutId: "cs_x" });
  assert.equal((await desk.stub.studioOrder(token.id)).approved, null);
  assert.equal((await call(request("/api/website-studio/handoff", { body: { name: "Anna", email: "anna@example.com" }, cookie }))).status, 200);
  const handed = await desk.stub.studioOrder(token.id);
  assert.equal(handed.approved.html, "<h1>Zwei</h1>");
  assert.equal(handed.approved.label, "grün");
  assert.ok(handed.approved.at > 0);

  await put([{ html: "<h1>Eins</h1>", label: "Erster Entwurf" }, { html: "<h1>Zwei</h1>", label: "grün" }, { html: "<h1>Drei</h1>", label: "später" }], 2);
  const later = await desk.stub.studioOrder(token.id);
  assert.equal(later.approved.html, "<h1>Zwei</h1>", "still what was handed over");
  assert.equal(later.state.versions[2].html, "<h1>Drei</h1>", "the newer draft is there too");
  assert.equal(currentVersion(later.state).html, "<h1>Drei</h1>");
  assert.equal(currentVersion({ versions: [] }), null);
});

test("a new checkout closes the earlier open payment page; a completed one is booked instead of paid twice", async (t) => {
  const { call, desk } = setup();
  const cookie = cookieOf(await call(request("/api/website-studio", { body: create })));
  const id = parseProjectToken(cookie.split("=")[1]).id;
  const sent = [];
  let earlier = { id: "cs_test_first", status: "open" };
  let count = 0;
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const u = String(url);
    sent.push(`${init.method || "GET"} ${u.replace("https://api.stripe.com/v1/", "")}`);
    if (u.includes("/tax_rates") && init.method === "GET") return Response.json({ data: [{ id: "txr_19", percentage: 19, inclusive: true, active: true, metadata: { app: "narli-studio" } }] });
    if (u.endsWith("/tax_rates")) return Response.json({ id: "txr_19" });
    if (u.endsWith("/checkout/sessions/cs_test_first")) return Response.json(earlier);
    if (u.endsWith("/expire")) return Response.json({ ...earlier, status: "expired" });
    count += 1;
    return Response.json({ id: count === 1 ? "cs_test_first" : `cs_test_next${count}`, url: "https://checkout.stripe.com/c/pay/x" });
  });
  const account = await signInAs(desk);
  const pay = () => call(request("/api/website-studio/checkout", { body: { plan: "diy", terms: true, start: true }, cookie: `${cookie}; ${account}` }));

  assert.equal((await pay()).status, 200);
  assert.equal(sent.some((s) => s.includes("expire")), false, "nothing to close the first time");
  sent.length = 0;
  assert.equal((await pay()).status, 200);
  assert.ok(sent.includes("POST checkout/sessions/cs_test_first/expire"), "the open page is closed first");
  assert.ok(sent.indexOf("POST checkout/sessions/cs_test_first/expire") < sent.indexOf("POST checkout/sessions"));

  // The stored session is cs_test_next2 now; make the next look at a first one that was paid meanwhile.
  await desk.stub.startStudioCheckout(id, parseProjectToken(cookie.split("=")[1]).key, { id: "cs_test_first", plan: "diy" });
  earlier = session(id, { id: "cs_test_first", payment_status: "unpaid" });
  const pending = await pay();
  assert.equal(pending.status, 409);
  assert.deepEqual(await pending.json(), { error: "payment_pending" });

  earlier = session(id, { id: "cs_test_first" });
  sent.length = 0;
  const paid = await pay();
  assert.deepEqual(await paid.json(), { error: "paid" });
  assert.equal(sent.includes("POST checkout/sessions"), false, "no second payment page");
  assert.equal((await desk.stub.studioOrder(id)).status, "paid");
});
