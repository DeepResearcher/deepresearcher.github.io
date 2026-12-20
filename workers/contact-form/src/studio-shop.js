// Website-Studio: the visitor's project (cookie "nd_studio"), the free prompts and the payment with
// Stripe Checkout. Docs: README.md, "Website-Studio: free prompts and payment".
//   GET  /api/website-studio/project[?session_id=cs_…]  the visitor's project and the offer
//   PUT  /api/website-studio/project                    keeps the work (versions, chat)
//   POST /api/website-studio/import                     reads the visitor's current website (studio-import.js)
//   POST /api/website-studio/project/claim              {token: "<id>.<key>"} opens a paid project on this device
//   POST /api/website-studio/checkout                   {plan, social, terms, start} -> {url} of Stripe Checkout
//   POST /api/website-studio/handoff                    the customer's details after payment -> e-mail to us
//   POST /api/website-studio/stripe-webhook             Stripe events (signed with STRIPE_WEBHOOK_SECRET)
// Payment is on when STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET are set and STUDIO_PAYWALL is not "false".
// Without it the studio works as before (no prompt limit per project) and the projects are still kept.
import { checkSiteUrl, readSite } from "./studio-import.js";
import { desk } from "./desk.js";
import { isEmail } from "./message.js";
import { MAX_PAGE_HTML, stripDesign } from "./studio-html.js";
import { accountEmail } from "./studio-session.js";
import { OWNER_MAILS_PER_HOUR, SITE_URL, isToken, newThreadId, newToken, plainMail, sha256Hex } from "./support-core.js";
import { INVITE_PROMPTS } from "./studio-store.js";

/** AI prompts (first draft and changes) before payment, and after it per paid project (fair use). */
export const FREE_PROMPTS = 3;
export const PAID_PROMPTS = 200;
/** Free prompts per IP address and day, across projects (deleting the cookie does not give more). */
export const FREE_PER_IP_DAY = 9;
export const STRIPE_APP = "narli-studio";

export const PLANS = {
  diy: {
    cents: 3990,
    label: "Selbst gestalten",
    name: "Website-Studio: Selbst gestalten",
    description: "Statische einseitige Website: Freischaltung des Website-Studios, Veröffentlichung durch NARLI DIGITAL, 1 Jahr Hosting. Domain nicht enthalten.",
  },
  service: {
    cents: 8990,
    label: "Wir gestalten für Sie",
    name: "Website-Studio: Wir gestalten für Sie",
    description: "Statische einseitige Website: Gestaltung durch NARLI DIGITAL auf Basis Ihres Entwurfs, Veröffentlichung, 1 Jahr Hosting. Domain nicht enthalten.",
  },
};
/** Social Media Start: 49,90 € in the first month (set-up and care), then 29,90 € a month. */
export const SOCIAL_START = {
  setupCents: 2000,
  monthlyCents: 2990,
  setupName: "Social Media Start: Einrichtung",
  monthlyName: "Social Media Start: Betreuung (monatlich)",
  monthlyDescription: "Betreuung Ihrer Social-Media-Profile, monatlich kündbar.",
};
export const SOCIAL_CHANNELS = ["Instagram", "Facebook", "LinkedIn", "TikTok", "Google Business"];
/** Hosting after the first 12 months: offered before they end, 12 more months for this price; never renewed by itself. */
export const RENEWAL_CENTS = 4990;

export const orderTotal = (plan, social) => PLANS[plan].cents + (social ? SOCIAL_START.setupCents + SOCIAL_START.monthlyCents : 0);
export const euro = (cents) => `${(cents / 100).toFixed(2).replace(".", ",")} €`;

export const paywallOn = (env) => env.STUDIO_PAYWALL !== "false" && Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET);

const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...NO_STORE, ...headers } });

// ---------- the project cookie ----------

const COOKIE = "nd_studio";
const COOKIE_DAYS = 180;
const PROJECT_TOKEN = /^([0-9a-z]{6,10}-[0-9a-f]{12})\.([0-9a-f]{48})$/;

export function parseProjectToken(value) {
  const match = typeof value === "string" ? value.match(PROJECT_TOKEN) : null;
  return match ? { id: match[1], key: match[2] } : null;
}

export function readProjectCookie(request) {
  const match = (request.headers.get("Cookie") || "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  return match ? parseProjectToken(decodeURIComponent(match[1])) : null;
}

/**
 * True when the browser tab works on another project than the cookie names. All tabs share one cookie, so opening a
 * project under "Meine Projekte" in one tab moves the cookie away from the project another tab still shows; that tab
 * must not save its work (or pay, or hand off) into the newly opened project. Tabs send the project they show in
 * this header; requests without it (a page loaded before this check existed) are let through.
 */
export function otherProject(request, token) {
  const ref = request.headers.get("X-Studio-Project");
  return Boolean(ref && token && ref !== token.id);
}

/** Shared by www and the bare domain, so a project survives a switch between them. */
export function projectCookie({ id, key }, host) {
  const domain = /(^|\.)narli-digital\.de$/.test(host) ? "; Domain=narli-digital.de" : "";
  return `${COOKIE}=${id}.${key}; Path=/; Max-Age=${COOKIE_DAYS * 86400}; HttpOnly; Secure; SameSite=Lax${domain}`;
}

export function clearProjectCookie(host) {
  const domain = /(^|\.)narli-digital\.de$/.test(host) ? "; Domain=narli-digital.de" : "";
  return `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax${domain}`;
}

async function newProject(env) {
  const token = { id: newThreadId(), key: newToken() };
  await desk(env).createStudioProject(token);
  return token;
}

export const isPaidStatus = (status) => status !== "free" && status !== "refunded";

/**
 * Counts one AI prompt for the visitor's project (made on the first prompt). Returns
 * {token, cookie, paid, invited, left} or {error, status, cookie}. `left` is null when payment is off.
 */
export async function chargePrompt(request, env) {
  const host = new URL(request.url).hostname;
  const paywall = paywallOn(env);
  const limits = { free: paywall ? FREE_PROMPTS : Number.MAX_SAFE_INTEGER, paid: PAID_PROMPTS };
  let token = readProjectCookie(request);
  if (otherProject(request, token)) return { error: "other_project", status: 409, cookie: null };
  let cookie = null;
  let used = token ? await desk(env).useStudioPrompt(token.id, token.key, limits) : { error: "not_found" };
  if (used.error === "not_found") {
    token = await newProject(env);
    cookie = projectCookie(token, host);
    used = await desk(env).useStudioPrompt(token.id, token.key, limits);
    // Signed in: the new project is saved under the address right away.
    const email = await accountEmail(request, env).catch(() => null);
    if (email) await desk(env).attachStudioProject(token.id, email, { key: token.key }).catch(() => {});
  }
  if (used.error === "locked") return { error: "locked", status: 402, cookie };
  if (used.error === "paid_limit") return { error: "paid_limit", status: 429, cookie };
  if (used.error) return { error: "unavailable", status: 503, cookie };
  const paid = isPaidStatus(used.project.status);
  return { token, cookie, paid, invited: used.project.invited, left: paywall || paid ? used.left : null };
}

/** Free prompts per IP address and day (only while payment is on). */
export async function freeIpAllowed(request, env) {
  if (!paywallOn(env)) return true;
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const hash = (await sha256Hex(`studio-free:${ip}`)).slice(0, 24);
  return desk(env).allowToday(`studio-free:${hash}`, FREE_PER_IP_DAY);
}

// ---------- Stripe ----------

/** Stripe's form encoding: nested objects and arrays as a[b][0][c]=v. */
export function encodeForm(value, prefix = "", out = []) {
  if (value === undefined || value === null) return out;
  if (Array.isArray(value)) value.forEach((item, index) => encodeForm(item, `${prefix}[${index}]`, out));
  else if (typeof value === "object") for (const [key, item] of Object.entries(value)) encodeForm(item, prefix ? `${prefix}[${key}]` : key, out);
  else out.push(`${encodeURIComponent(prefix)}=${encodeURIComponent(String(value))}`);
  return out;
}

export async function stripe(env, method, path, params) {
  const query = params && method === "GET" ? `?${encodeForm(params).join("&")}` : "";
  const body = params && method !== "GET" ? encodeForm(params).join("&") : undefined;
  const response = await fetch(`https://api.stripe.com/v1/${path}${query}`, {
    method,
    headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, ...(body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
    body,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data?.error?.message || `stripe ${response.status}`), { status: response.status });
  return data;
}

const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function hmacHex(secret, text) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text)));
}

/** Checks the Stripe-Signature header (t=…,v1=…) of a webhook, at most `tolerance` seconds old. */
export async function verifyStripeSignature(payload, header, secret, now = Date.now(), tolerance = 300) {
  if (!header || !secret) return false;
  const pairs = String(header).split(",").map((part) => part.split("="));
  const t = Number(pairs.find(([k]) => k === "t")?.[1]);
  const signatures = pairs.filter(([k]) => k === "v1").map(([, v]) => v);
  if (!Number.isFinite(t) || Math.abs(now / 1000 - t) > tolerance || !signatures.length) return false;
  const expected = await hmacHex(secret, `${t}.${payload}`);
  return signatures.some((signature) => signature.length === expected.length && timingSafe(signature, expected));
}

function timingSafe(a, b) {
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** The inclusive 19 % German VAT rate for invoices: found or made once per mode (test/live), then kept. */
async function taxRate(env) {
  const live = /^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY || "");
  const name = `stripe_tax_rate_${live ? "live" : "test"}`;
  const saved = await desk(env).studioSetting(name);
  if (saved) return saved;
  const list = await stripe(env, "GET", "tax_rates", { active: "true", inclusive: "true", limit: 100 });
  const found = (list.data || []).find((rate) => Number(rate.percentage) === 19 && rate.inclusive && (rate.country === "DE" || rate.jurisdiction === "DE"));
  const rate = found || (await stripe(env, "POST", "tax_rates", {
    display_name: "MwSt.", description: "Umsatzsteuer 19 %", percentage: 19, inclusive: true, country: "DE", jurisdiction: "DE", tax_type: "vat",
  }));
  await desk(env).setStudioSetting(name, rate.id);
  return rate.id;
}

export async function checkoutParams(env, { project, plan, social, origin, email = "" }) {
  const tax = await taxRate(env);
  const item = (cents, product, recurring) => ({
    price_data: { currency: "eur", unit_amount: cents, product_data: product, ...(recurring ? { recurring: { interval: "month" } } : {}) },
    quantity: 1,
    tax_rates: [tax],
  });
  const line_items = [item(PLANS[plan].cents, { name: PLANS[plan].name, description: PLANS[plan].description })];
  if (social) {
    line_items.push(
      item(SOCIAL_START.monthlyCents, { name: SOCIAL_START.monthlyName, description: SOCIAL_START.monthlyDescription }, true),
      item(SOCIAL_START.setupCents, { name: SOCIAL_START.setupName }),
    );
  }
  const metadata = { app: STRIPE_APP, project, plan, social: social ? "start" : "" };
  return {
    mode: social ? "subscription" : "payment",
    line_items,
    client_reference_id: project,
    // The account's address (sign-in is needed to order): Stripe shows it fixed, so the order and the panel match.
    ...(email ? { customer_email: email } : {}),
    metadata,
    locale: "de",
    billing_address_collection: "required",
    tax_id_collection: { enabled: true },
    success_url: `${origin}/website-studio?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/website-studio?checkout=cancel`,
    ...(social
      ? { subscription_data: { metadata } }
      : { customer_creation: "always", invoice_creation: { enabled: true, invoice_data: { metadata } }, payment_intent_data: { metadata } }),
  };
}

// ---------- e-mails to the owner ----------

function tellOwner(env, ctx, deps, mail) {
  if (!env.CONTACT_TO || !env.CONTACT_FROM || !env.MAIL || !deps?.EmailMessage) return;
  const work = async () => {
    try {
      if (!(await desk(env).allow("owner", OWNER_MAILS_PER_HOUR))) return;
      const raw = plainMail({ from: env.CONTACT_FROM, fromName: "NARLI DIGITAL Website-Studio", to: env.CONTACT_TO, ...mail });
      await env.MAIL.send(new deps.EmailMessage(env.CONTACT_FROM, env.CONTACT_TO, raw));
    } catch (error) {
      console.error("studio: owner e-mail failed:", error?.message || String(error));
    }
  };
  if (ctx?.waitUntil) ctx.waitUntil(work());
  else return work();
}

/** An e-mail to a customer (the order confirmation); capped per day against misuse. */
function tellCustomer(env, ctx, deps, to, mail) {
  if (!to || !isEmail(to) || !env.CONTACT_FROM || !env.MAIL || !deps?.EmailMessage) return;
  const work = async () => {
    try {
      if (!(await desk(env).allowToday("studio-customer-mail", CUSTOMER_MAILS_PER_DAY))) return;
      const raw = plainMail({ from: env.CONTACT_FROM, fromName: "NARLI DIGITAL", to, replyTo: env.CONTACT_TO || env.CONTACT_FROM, ...mail });
      await env.MAIL.send(new deps.EmailMessage(env.CONTACT_FROM, to, raw));
    } catch (error) {
      console.error("studio: customer e-mail failed:", error?.message || String(error));
    }
  };
  if (ctx?.waitUntil) ctx.waitUntil(work());
  else return work();
}

const CUSTOMER_MAILS_PER_DAY = 100;
export const PANEL_URL = `${SITE_URL}/kundenbereich`;

/** The order confirmation to the customer: what was ordered, what happens next, where the panel is. */
export function orderMail(project) {
  const plan = PLANS[project.plan];
  const next = project.plan === "service"
    ? [
      "So geht es weiter:",
      "1. Öffnen Sie Ihr Projekt im Website-Studio und schicken Sie uns unter „Angaben senden“ Ihre Angaben",
      "   (Texte, Bilder, Öffnungszeiten, Angaben für Impressum und Datenschutz).",
      "2. Wir gestalten Ihre Website auf Basis Ihres Entwurfs fertig und melden uns innerhalb von zwei Werktagen.",
      "3. Nach Ihrer Freigabe veröffentlichen wir die Website.",
    ]
    : [
      "So geht es weiter:",
      `1. Das Website-Studio ist für Ihr Projekt freigeschaltet: Sie haben bis zu ${PAID_PROMPTS} weitere KI-Schritte und sehen den HTML-Code.`,
      "2. Wenn Ihre Website fertig ist, klicken Sie im Studio auf „Veröffentlichen lassen“ und schicken uns Ihre Angaben.",
      "3. Wir veröffentlichen die gewählte Version und melden uns innerhalb von zwei Werktagen.",
    ];
  return {
    subject: `Ihre Bestellung bei NARLI DIGITAL: ${plan?.label || project.plan}`,
    body: [
      "Guten Tag,",
      "",
      "vielen Dank für Ihre Bestellung im Website-Studio von NARLI DIGITAL.",
      "",
      `Paket: ${plan?.name || project.plan}`,
      ...(project.social ? [`Dazu: Social Media Start (danach ${euro(SOCIAL_START.monthlyCents)} im Monat, monatlich kündbar)`] : []),
      `Bezahlt: ${euro(project.amount)} (inkl. 19 % MwSt.)`,
      "",
      ...next,
      "",
      `Ihr Kundenbereich: ${PANEL_URL}`,
      `Melden Sie sich dort mit dieser E-Mail-Adresse (${project.email}) an. Sie sehen den Stand Ihrer Website,`,
      "öffnen Ihr Projekt im Studio, lassen Änderungen veröffentlichen und finden Ihre Rechnungen.",
      "",
      "Die Rechnung schickt Ihnen unser Zahlungsdienstleister Stripe in einer eigenen E-Mail.",
      `Das Hosting gilt 12 Monate ab der Veröffentlichung. Vor Ablauf bieten wir Ihnen eine Verlängerung um 12 Monate für ${euro(RENEWAL_CENTS)} an;`,
      "sie verlängert sich nicht von selbst.",
      "",
      "Fragen? Antworten Sie einfach auf diese E-Mail.",
      "",
      "Viele Grüße",
      "NARLI DIGITAL",
      "Süleyman Serhan Narlı · Am Sportplatz 2 · 15366 Hoppegarten",
      "info@narli-digital.de · +49 152 57848836",
    ].join("\r\n"),
  };
}

const adminLink = (id) => `${SITE_URL}/admin/destek/studio?p=${encodeURIComponent(id)}`;

export function paidMail(project) {
  const plan = PLANS[project.plan]?.label || project.plan;
  return {
    replyTo: project.email || undefined,
    subject: `Website-Studio: neue Bestellung (${plan}, ${euro(project.amount)})`,
    body: [
      "Neue Bestellung im Website-Studio auf narli-digital.de",
      "",
      `Paket: ${plan}`,
      `Social Media Start: ${project.social ? "ja (monatlich)" : "nein"}`,
      `Bezahlt: ${euro(project.amount)} (inkl. MwSt.)`,
      `Kunde: ${project.email || "unbekannt"}`,
      `Projekt: ${project.id}`,
      "",
      project.plan === "service"
        ? "Der Kunde sendet als Nächstes seine Angaben; dann übernehmen wir die Gestaltung."
        : "Der Kunde gestaltet weiter und beauftragt dann die Veröffentlichung.",
      "",
      `Entwurf und Angaben: ${adminLink(project.id)}`,
    ].join("\r\n"),
  };
}

export function handoffMail(project, { republish = false } = {}) {
  const h = project.handoff || {};
  const plan = PLANS[project.plan]?.label || project.plan;
  return {
    replyTo: h.email || project.email || undefined,
    subject: `Website-Studio: ${republish ? "Änderungen veröffentlichen" : "Angaben"} von ${h.company || h.name || project.email} (${plan})`,
    body: [
      republish ? "Die Website ist schon online; der Kunde möchte seine Änderungen veröffentlichen lassen (neue freigegebene Version)."
        : project.plan === "service" ? "Der Kunde möchte, dass wir die Gestaltung übernehmen." : "Der Kunde ist fertig und möchte die Website veröffentlichen lassen.",
      "",
      `Name: ${h.name || ""}`,
      `E-Mail: ${h.email || ""}`,
      `Telefon: ${h.phone || "-"}`,
      `Unternehmen: ${h.company || "-"}`,
      `Domain: ${h.domain || "-"}`,
      ...(project.social ? [`Social-Media-Kanäle: ${(h.channels || []).join(", ") || "noch offen"}`] : []),
      "",
      "Nachricht:",
      h.message || "-",
      "",
      `Entwurf und Angaben: ${adminLink(project.id)}`,
    ].join("\r\n"),
  };
}

// ---------- payments ----------

/** Applies a Checkout session (webhook or the return page). Ignores sessions of other apps on the same Stripe account. */
export async function applySession(env, ctx, deps, session) {
  if (session?.metadata?.app !== STRIPE_APP) return { ignored: true };
  const id = session.client_reference_id || session.metadata.project;
  const paid = session.status === "complete" && (session.payment_status === "paid" || session.payment_status === "no_payment_required");
  if (!id || !paid) return { pending: true };
  const plan = PLANS[session.metadata.plan] ? session.metadata.plan : null;
  const social = session.metadata.social === "start";
  if (!plan || session.currency !== "eur" || Number(session.amount_total) !== orderTotal(plan, social)) {
    console.error("studio: checkout session does not match the price list:", session.id);
    return { error: "amount" };
  }
  const result = await desk(env).markStudioPaid(id, {
    plan,
    social: social ? "start" : "",
    email: String(session.customer_details?.email || session.customer_email || "").slice(0, 200),
    amount: Number(session.amount_total),
    checkoutId: session.id,
    paymentIntent: typeof session.payment_intent === "string" ? session.payment_intent : "",
    subscription: typeof session.subscription === "string" ? session.subscription : "",
  });
  if (typeof session.customer === "string" && session.customer) await desk(env).setStudioCustomer(id, session.customer).catch(() => {});
  if (result.first) {
    await tellOwner(env, ctx, deps, paidMail(result.project));
    await tellCustomer(env, ctx, deps, result.project.email, orderMail(result.project));
  }
  return result;
}

async function webhook(request, env, ctx, deps) {
  if (!env.STRIPE_WEBHOOK_SECRET) return json({ error: "config" }, 503);
  const payload = await request.text();
  if (payload.length > 500_000) return json({ error: "size" }, 413);
  if (!(await verifyStripeSignature(payload, request.headers.get("Stripe-Signature"), env.STRIPE_WEBHOOK_SECRET))) {
    return json({ error: "signature" }, 400);
  }
  let event;
  try {
    event = JSON.parse(payload);
  } catch {
    return json({ error: "json" }, 400);
  }
  const object = event?.data?.object || {};
  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    await applySession(env, ctx, deps, object);
  } else if (event.type === "charge.refunded" && object.refunded) {
    await desk(env).markStudioRefunded(typeof object.payment_intent === "string" ? object.payment_intent : "");
  } else if (event.type === "customer.subscription.deleted" && object.metadata?.app === STRIPE_APP) {
    await desk(env).endStudioSubscription(object.id);
  } else if (event.type === "customer.subscription.updated" && object.metadata?.app === STRIPE_APP) {
    // Cancelled (or resumed) in the customer portal: it runs until the end of the paid month.
    await desk(env).setStudioSubscriptionEnding(object.id, Boolean(object.cancel_at_period_end || object.cancel_at));
  }
  return json({ received: true });
}

// ---------- the visitor's requests ----------

const clean = (value, max) =>
  typeof value === "string" ? value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, max) : "";

/** The work the browser keeps on the server: cleaned, at most 12 versions and 60 chat messages. */
export function cleanState(state) {
  if (!state || typeof state !== "object") return null;
  const versions = (Array.isArray(state.versions) ? state.versions : [])
    .filter((v) => typeof v?.html === "string" && v.html.length <= MAX_PAGE_HTML)
    .slice(-12)
    .map((v) => ({ html: stripDesign(v.html), label: clean(v.label, 60) || "Entwurf" }));
  const chat = (Array.isArray(state.chat) ? state.chat : [])
    .filter((m) => m?.role === "user" || m?.role === "studio")
    .slice(-60)
    .map((m) => ({ role: m.role, text: clean(m.text, 2000) }));
  const current = Math.min(Math.max(Number.parseInt(state.current, 10) || 0, 0), Math.max(versions.length - 1, 0));
  return { versions, current, chat, brief: clean(state.brief, 1200) };
}

export function clientView(project, token, origin, env) {
  const paid = isPaidStatus(project.status);
  const paywall = paywallOn(env);
  const free = project.invited ? INVITE_PROMPTS : FREE_PROMPTS;
  return {
    status: project.status,
    paid,
    plan: project.plan,
    social: project.social,
    prompts: project.prompts,
    free,
    left: paid ? free + PAID_PROMPTS - project.prompts : paywall ? Math.max(free - project.prompts, 0) : null,
    email: paid ? project.email : "",
    handoffSent: Boolean(project.handoff?.at),
    ref: token.id,
    link: paid ? `${origin}/website-studio?projekt=${token.id}.${token.key}` : null,
    state: project.state && Array.isArray(project.state.versions) ? project.state : null,
  };
}

export const offer = (env) => ({ paywall: paywallOn(env), free: FREE_PROMPTS, paidPrompts: PAID_PROMPTS });

export async function readBody(request, limit) {
  if (!(request.headers.get("Content-Type") || "").toLowerCase().startsWith("application/json")) return null;
  const text = await request.text();
  if (text.length > limit) return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

export async function perIpHour(request, env, scope, limit) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const hash = (await sha256Hex(`${scope}:${ip}`)).slice(0, 24);
  return desk(env).allow(`ip:${scope}:${hash}`, limit);
}

async function getProject(request, env, ctx, deps, url) {
  const token = readProjectCookie(request);
  let project = token ? await desk(env).studioProject(token.id, token.key) : null;
  const sessionId = url.searchParams.get("session_id") || "";
  // Back from Stripe before the webhook: ask Stripe directly.
  if (project && project.status === "free" && /^cs_(test|live)_[A-Za-z0-9]{10,200}$/.test(sessionId) && env.STRIPE_SECRET_KEY) {
    try {
      const session = await stripe(env, "GET", `checkout/sessions/${sessionId}`);
      if (session.client_reference_id === project.id) {
        await applySession(env, ctx, deps, session);
        project = await desk(env).studioProject(token.id, token.key);
      }
    } catch (error) {
      console.error("studio: reading the checkout session failed:", error?.message || String(error));
    }
  }
  const view = project ? clientView(project, token, url.origin, env) : null;
  if (view?.paid && /^cs_live_[A-Za-z0-9]{10,200}$/.test(sessionId) && sessionId === project.checkout?.id) {
    view.purchase = { cents: project.amount, transactionId: "studio-" + (await sha256Hex(sessionId)).slice(0, 32) };
  }
  return json({ project: view, offer: offer(env) });
}

async function putProject(request, env) {
  const token = readProjectCookie(request);
  if (!token) return json({ error: "not_found" }, 404);
  if (otherProject(request, token)) return json({ error: "other_project" }, 409);
  const body = await readBody(request, 1_200_000);
  const state = cleanState(body?.state);
  // A filtered or empty version must never acknowledge a save and replace the last usable draft.
  if (!state?.versions.length || state.versions.length !== body.state.versions.length ||
      state.versions.some(version => !version.html.trim())) return json({ error: "state" }, 422);
  const text = JSON.stringify(state);
  if (text.length > 950_000) return json({ error: "size" }, 413);
  const ok = await desk(env).saveStudioState(token.id, token.key, text);
  return ok ? json({ ok: true }) : json({ error: "not_found" }, 404);
}

async function claimProject(request, env, url) {
  const body = await readBody(request, 2000);
  const token = parseProjectToken(body?.token);
  if (!token || !(await perIpHour(request, env, "studio-claim", 30))) return json({ error: "not_found" }, 404);
  const project = await desk(env).studioProject(token.id, token.key);
  if (!project) return json({ error: "not_found" }, 404);
  return json({ project: clientView(project, token, url.origin, env), offer: offer(env) }, 200, { "Set-Cookie": projectCookie(token, url.hostname) });
}

async function redeemInvite(request, env, url) {
  const body = await readBody(request, 2000);
  if (!isToken(body?.code) || !(await perIpHour(request, env, "studio-invite", 30))) {
    return json({ error: "invite" }, 404);
  }
  const result = await desk(env).redeemStudioInvite({
    hash: await sha256Hex(body.code),
    token: { id: newThreadId(), key: newToken() },
    current: readProjectCookie(request),
  });
  if (!result) return json({ error: "invite" }, 404);

  const { token, project } = result;
  const email = await accountEmail(request, env).catch(() => null);
  if (email) await desk(env).attachStudioProject(token.id, email, { key: token.key }).catch(() => {});
  return json({ project: clientView(project, token, url.origin, env), offer: offer(env) }, 200, {
    "Set-Cookie": projectCookie(token, url.hostname),
  });
}

async function checkout(request, env, ctx, deps, url) {
  if (!paywallOn(env)) return json({ error: "payment_off" }, 503);
  const body = await readBody(request, 4000);
  const plan = PLANS[body?.plan] ? body.plan : null;
  if (!plan) return json({ error: "plan" }, 422);
  if (body.terms !== true || body.start !== true) return json({ error: "consent" }, 422);
  // Ordering needs an account: the order, its invoices and the customer panel belong to that address.
  const email = await accountEmail(request, env).catch(() => null);
  if (!email) return json({ error: "signed_out" }, 401);
  if (!(await perIpHour(request, env, "studio-checkout", 20))) return json({ error: "rate" }, 429);
  let token = readProjectCookie(request);
  if (otherProject(request, token)) return json({ error: "other_project" }, 409);
  let cookie = null;
  if (!token || !(await desk(env).studioProject(token.id, token.key))) {
    token = await newProject(env);
    cookie = projectCookie(token, url.hostname);
  }
  const project = await desk(env).studioProject(token.id, token.key);
  if (isPaidStatus(project.status)) return json({ error: "paid" }, 409);
  if (!(await desk(env).attachStudioProject(token.id, email, { key: token.key }))) return json({ error: "other_account" }, 409);
  const earlier = await settleEarlierCheckout(env, ctx, deps, project.checkout?.id);
  if (earlier) return json({ error: earlier }, 409);
  const social = body.social === true;
  try {
    const session = await stripe(env, "POST", "checkout/sessions", await checkoutParams(env, { project: token.id, plan, social, origin: url.origin, email }));
    await desk(env).startStudioCheckout(token.id, token.key, {
      id: session.id, plan, social, terms: true, startNow: true, at: Date.now(),
    });
    return json({ url: session.url }, 200, cookie ? { "Set-Cookie": cookie } : {});
  } catch (error) {
    console.error("studio: creating the checkout session failed:", error?.message || String(error));
    return json({ error: "stripe" }, 502);
  }
}

/**
 * Only one payment page per project may be open, so a second tab (or a second click after "back") cannot lead to a
 * second payment. The earlier session is closed at Stripe before a new one is made. If it was completed meanwhile,
 * no new one is made: "paid" (booked now, in case the webhook has not arrived yet) or "payment_pending" (a bank
 * payment that Stripe still has to confirm). Otherwise false.
 */
export async function settleEarlierCheckout(env, ctx, deps, sessionId) {
  if (typeof sessionId !== "string" || !/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return false;
  let earlier;
  try {
    earlier = await stripe(env, "GET", `checkout/sessions/${sessionId}`);
  } catch (error) {
    console.error("studio: reading the earlier checkout session failed:", error?.message || String(error));
    return false;
  }
  if (earlier.status === "complete") {
    const result = await applySession(env, ctx, deps, earlier);
    return result.project ? "paid" : result.pending ? "payment_pending" : false;
  }
  if (earlier.status === "open") {
    await stripe(env, "POST", `checkout/sessions/${sessionId}/expire`).catch((error) => {
      console.error("studio: closing the earlier checkout session failed:", error?.message || String(error));
    });
  }
  return false;
}

/**
 * "Schon eine Website?": reads the visitor's current website and returns its business facts and a description for
 * the first AI step. Costs no AI step; the visitor must confirm the site is theirs (or that they may use it).
 */
async function importSite(request, env) {
  const body = await readBody(request, 1000);
  if (body?.allowed !== true) return json({ error: "consent" }, 422);
  const url = checkSiteUrl(body.url);
  if (!url) return json({ error: "url" }, 422);
  if (!(await perIpHour(request, env, "studio-import", 15))) return json({ error: "rate" }, 429);
  const site = await readSite(url);
  if (site.error) return json({ error: site.error }, 422);
  return json({ host: site.host, facts: site.facts, found: site.pages.map((p) => p.kind), brief: site.brief });
}

export function cleanHandoff(body) {
  const handoff = {
    name: clean(body?.name, 120),
    email: clean(body?.email, 200).toLowerCase(),
    phone: clean(body?.phone, 60),
    company: clean(body?.company, 160),
    domain: clean(body?.domain, 120),
    message: clean(body?.message, 3000),
    channels: (Array.isArray(body?.channels) ? body.channels : []).filter((c) => SOCIAL_CHANNELS.includes(c)),
  };
  if (handoff.name.length < 2) return { error: "name" };
  if (!isEmail(handoff.email)) return { error: "email" };
  return { handoff };
}

async function handoff(request, env, ctx, deps) {
  const token = readProjectCookie(request);
  if (!token) return json({ error: "not_found" }, 404);
  if (otherProject(request, token)) return json({ error: "other_project" }, 409);
  const body = await readBody(request, 8000);
  const { handoff: details, error } = cleanHandoff(body);
  if (error) return json({ error }, 422);
  if (!(await perIpHour(request, env, "studio-handoff", 10))) return json({ error: "rate" }, 429);
  const result = await desk(env).saveStudioHandoff(token.id, token.key, details);
  if (result.error) return json({ error: result.error }, result.error === "not_paid" ? 402 : 404);
  await tellOwner(env, ctx, deps, handoffMail(result.project, { republish: result.republish }));
  return json({ ok: true });
}

// ---------- cancelling and withdrawing: "Verträge hier kündigen" (§ 312k BGB, /kuendigen) and
// "Vertrag hier widerrufen" (§ 356a BGB, /widerrufen). Both confirm receipt by e-mail at once and stop a Social Media
// Start subscription at the end of the paid month; refunds after a withdrawal are made by hand in Stripe.

const NOTICE_TYPES = {
  kuendigung: { noun: "Kündigung", your: "Ihre Kündigung", page: "/kuendigen" },
  widerruf: { noun: "Widerruf", your: "Ihren Widerruf", page: "/widerrufen" },
};
const CANCEL_KINDS = { ordentlich: "ordentliche Kündigung", ausserordentlich: "außerordentliche Kündigung" };
const CONFIRMATIONS_PER_DAY = 60;
const berlinTime = (date) =>
  new Intl.DateTimeFormat("de-DE", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Berlin" }).format(date);
const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value || "");
const germanDate = (value) => value.split("-").reverse().join(".");

export function cleanNotice(body) {
  const notice = {
    type: NOTICE_TYPES[body?.type] ? body.type : "kuendigung",
    name: clean(body?.name, 120),
    email: clean(body?.email, 200).toLowerCase(),
    contract: clean(body?.contract, 200),
    reference: clean(body?.reference, 300),
    ordered: isDate(body?.ordered) ? body.ordered : "",
    kind: CANCEL_KINDS[body?.kind] ? body.kind : "ordentlich",
    reason: clean(body?.reason, 2000),
    when: isDate(body?.when) ? body.when : "next",
  };
  if (notice.name.length < 2) return { error: "name" };
  if (!isEmail(notice.email)) return { error: "email" };
  if (notice.contract.length < 2) return { error: "contract" };
  if (notice.type === "kuendigung" && notice.kind === "ausserordentlich" && notice.reason.length < 3) return { error: "reason" };
  return { notice };
}

export function noticeMails(notice, { at, results }) {
  const type = NOTICE_TYPES[notice.type];
  const facts = [
    `Eingang: ${berlinTime(at)} Uhr`,
    `Name: ${notice.name}`,
    `E-Mail: ${notice.email}`,
    `Vertrag: ${notice.contract}`,
    ...(notice.reference ? [`Vertragsnummer oder Projekt-Link: ${notice.reference}`] : []),
    ...(notice.type === "widerruf"
      ? [...(notice.ordered ? [`Bestellt am: ${germanDate(notice.ordered)}`] : [])]
      : [
        `Art: ${CANCEL_KINDS[notice.kind]}${notice.kind === "ausserordentlich" ? ` (Grund: ${notice.reason})` : ""}`,
        `Zeitpunkt: ${notice.when === "next" ? "zum nächstmöglichen Zeitpunkt" : `zum ${germanDate(notice.when)}`}`,
      ]),
  ];
  const next = notice.type === "widerruf"
    ? "Wir prüfen Ihren Widerruf und erstatten Ihnen Zahlungen nach Maßgabe unserer Widerrufsbelehrung spätestens binnen 14 Tagen über das Zahlungsmittel, mit dem Sie bezahlt haben. Ein Social-Media-Abonnement buchen wir nicht weiter ab."
    : "Ein Abonnement endet zum Ende des bereits bezahlten Monats; danach buchen wir nichts mehr ab.";
  const customer = {
    subject: `Bestätigung: ${type.your} bei NARLI DIGITAL`,
    body: [
      `Guten Tag ${notice.name},`,
      "",
      `wir haben ${type.your} erhalten:`,
      "",
      ...facts,
      "",
      next,
      "Falls wir Ihre Angaben keinem Vertrag zuordnen können, melden wir uns bei Ihnen.",
      "",
      "Viele Grüße",
      "NARLI DIGITAL",
      "Süleyman Serhan Narlı · Am Sportplatz 2 · 15366 Hoppegarten",
      "info@narli-digital.de · +49 152 57848836",
    ].join("\r\n"),
  };
  const stopped = results.filter((r) => r.ok).length;
  const owner = {
    replyTo: notice.email,
    subject: `${type.noun}: ${notice.contract} (${notice.name})`,
    body: [
      `Ein${notice.type === "widerruf" ? "" : "e"} ${type.noun} ist über narli-digital.de${type.page} eingegangen.`,
      "",
      ...facts,
      "",
      results.length
        ? `Aktive Social-Media-Abos zu dieser E-Mail: ${results.length}, davon in Stripe zum Monatsende gekündigt: ${stopped}.`
        : "Kein aktives Social-Media-Abo mit dieser E-Mail gefunden: bitte von Hand zuordnen.",
      ...results.map((r) => `- Projekt ${r.id}: ${r.ok ? "in Stripe zum Monatsende gekündigt" : "Stripe-Kündigung fehlgeschlagen, bitte von Hand"} ${adminLink(r.id)}`),
      ...(notice.type === "widerruf"
        ? ["", "Widerruf: Zahlung in Stripe innerhalb von 14 Tagen erstatten (abzüglich eines anteiligen Betrags für bereits erbrachte Leistungen), Abo ggf. sofort beenden."]
        : []),
    ].join("\r\n"),
  };
  return { customer, owner };
}

async function notice(request, env, deps) {
  const body = await readBody(request, 8000);
  const { notice: details, error } = cleanNotice(body);
  if (error) return json({ error }, 422);
  if (!(await perIpHour(request, env, "studio-notice", 5))) return json({ error: "rate" }, 429);
  const at = new Date();
  const found = await desk(env).studioSubscriptionsByEmail(details.email);
  const results = [];
  for (const { id, subscription } of found.slice(0, 5)) {
    let ok = false;
    if (env.STRIPE_SECRET_KEY) {
      try {
        await stripe(env, "POST", `subscriptions/${encodeURIComponent(subscription)}`, { cancel_at_period_end: "true" });
        await desk(env).markStudioCancelling(id);
        ok = true;
      } catch (failure) {
        console.error("studio: stopping a subscription failed:", failure?.message || String(failure));
      }
    }
    results.push({ id, ok });
  }
  const mails = noticeMails(details, { at, results });
  await tellOwner(env, null, deps, mails.owner);
  // The confirmation on a durable medium (§ 312k Abs. 4, § 356a BGB) to the address given; capped per day against misuse.
  let confirmed = false;
  if (env.MAIL && env.CONTACT_FROM && deps?.EmailMessage && (await desk(env).allowToday("studio-notice-mail", CONFIRMATIONS_PER_DAY))) {
    try {
      const raw = plainMail({ from: env.CONTACT_FROM, fromName: "NARLI DIGITAL", to: details.email, replyTo: env.CONTACT_TO || env.CONTACT_FROM, ...mails.customer });
      await env.MAIL.send(new deps.EmailMessage(env.CONTACT_FROM, details.email, raw));
      confirmed = true;
    } catch (failure) {
      console.error("studio: confirmation e-mail failed:", failure?.message || String(failure));
    }
  }
  return json({ ok: true, at: at.toISOString(), received: berlinTime(at), confirmed });
}

/** Answers the project, payment and webhook paths, or null for any other path. */
export async function handleStudioShop(request, env, ctx, deps, allowedOrigins) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const routes = ["/api/website-studio/project", "/api/website-studio/project/claim", "/api/website-studio/invite", "/api/website-studio/checkout", "/api/website-studio/handoff", "/api/website-studio/cancel", "/api/website-studio/stripe-webhook", "/api/website-studio/import"];
  if (!routes.includes(path)) return null;
  if (!env.SUPPORT) return json({ error: "unavailable" }, 503);

  if (path === "/api/website-studio/stripe-webhook") {
    return request.method === "POST" ? webhook(request, env, ctx, deps) : json({ error: "method" }, 405, { Allow: "POST" });
  }
  if (path === "/api/website-studio/project" && request.method === "GET") return getProject(request, env, ctx, deps, url);
  if (!allowedOrigins.has(request.headers.get("Origin"))) return json({ error: "origin" }, 403);
  if (path === "/api/website-studio/project") return request.method === "PUT" ? putProject(request, env) : json({ error: "method" }, 405, { Allow: "GET, PUT" });
  if (request.method !== "POST") return json({ error: "method" }, 405, { Allow: "POST" });
  if (path === "/api/website-studio/project/claim") return claimProject(request, env, url);
  if (path === "/api/website-studio/invite") return redeemInvite(request, env, url);
  if (path === "/api/website-studio/checkout") return checkout(request, env, ctx, deps, url);
  if (path === "/api/website-studio/cancel") return notice(request, env, deps);
  if (path === "/api/website-studio/import") return importSite(request, env);
  return handoff(request, env, ctx, deps);
}
