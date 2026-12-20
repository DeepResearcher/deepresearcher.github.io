// Website-Studio accounts: save projects under an e-mail address and open them on any device. Three ways in:
// e-mail and password, Google, or a one-time link by e-mail (also "Passwort vergessen"). The free steps stay without
// sign-in. One session cookie for all three (studio-session.js).
//   POST /api/website-studio/register        {email, password} -> new account with a password, signed in
//   POST /api/website-studio/password-login  {email, password} -> signed in
//   POST /api/website-studio/password        {password} (signed in) -> sets or changes the password
//   GET  /api/website-studio/google          -> Google's sign-in page (OAuth, "openid email")
//   GET  /api/website-studio/google/callback -> back to the studio with an account status
//   POST /api/website-studio/login           {email, after?} -> a one-time link by e-mail (30 minutes) to /website-studio#anmelden=<token>
//   POST /api/website-studio/login/confirm   {token} -> signed in, with optional after for the panel or package review
//   GET  /api/website-studio/account         {account: {email, projects, hasPassword, google} | null, methods: {google}}
//   POST /api/website-studio/account/open    {id} -> opens one of the address's projects on this device
//   POST /api/website-studio/logout          ends the session and forgets the project in this browser
//   GET  /api/website-studio/panel           the customer panel (/kundenbereich): the address's orders and sites
//   POST /api/website-studio/panel/billing   {id} -> {url} of Stripe's customer portal (invoices, subscription)
// Signing in saves the project of this browser (and, for a link, of the browser that asked for it) under the address
// and opens the project changed last. A link or Google proves the address; only then are paid projects ordered with
// it at Stripe shown, and an unproven account someone made with that address and a password loses that password.
// The link is opened by the studio page and confirmed with a POST, so mail scanners that fetch links do not use it up.
import { desk } from "./desk.js";
import { isEmail } from "./message.js";
import { accountCookie, accountEmail, loginHash, readAccountCookie, SESSION_DAYS } from "./studio-session.js";
import {
  PANEL_URL, PLANS, RENEWAL_CENTS, SOCIAL_CHANNELS, clearProjectCookie, clientView, isPaidStatus, offer, perIpHour, projectCookie, readBody,
  readProjectCookie, stripe,
} from "./studio-shop.js";
import { MIN_PASSWORD } from "./studio-store.js";
import { DAY, isToken, newToken, plainMail, sha256Hex } from "./support-core.js";

export const LINK_MINUTES = 30;
/** Link e-mails: per address and hour, per IP address and hour, for everyone per day. */
const MAILS_PER_ADDRESS_HOUR = 3;
const MAILS_PER_IP_HOUR = 6;
const MAILS_PER_DAY = 200;
const MAX_PASSWORD = 200;
const GOOGLE_COOKIE = "nd_studio_google";
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
const ROUTES = [
  "/api/website-studio/login", "/api/website-studio/login/confirm", "/api/website-studio/account",
  "/api/website-studio/account/open", "/api/website-studio/logout", "/api/website-studio/register",
  "/api/website-studio/password-login", "/api/website-studio/password", "/api/website-studio/google",
  "/api/website-studio/google/callback", "/api/website-studio/panel", "/api/website-studio/panel/billing",
];

function json(body, status = 200, cookies = []) {
  const headers = new Headers({ "Content-Type": "application/json; charset=utf-8", ...NO_STORE });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(JSON.stringify(body), { status, headers });
}

function redirect(location, cookies = []) {
  const headers = new Headers({ Location: location, ...NO_STORE, "Referrer-Policy": "no-referrer" });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 302, headers });
}

export const cleanEmail = (value) => (typeof value === "string" ? value.trim().toLowerCase().slice(0, 200) : "");
const validPassword = (value) => typeof value === "string" && value.length >= MIN_PASSWORD && value.length <= MAX_PASSWORD;
export const googleOn = (env) => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
const methods = (env) => ({ google: googleOn(env), minPassword: MIN_PASSWORD });

export function loginMail(link) {
  return {
    subject: "Ihr Anmelde-Link für das Website-Studio",
    body: [
      "Guten Tag,",
      "",
      "mit diesem Link melden Sie sich im Website-Studio von NARLI DIGITAL an und öffnen Ihre Projekte, auf jedem Gerät:",
      "",
      link,
      "",
      `Der Link gilt ${LINK_MINUTES} Minuten und nur einmal. Danach bleiben Sie in diesem Browser angemeldet, bis Sie sich abmelden;`,
      "unter „Meine Projekte“ können Sie dann auch ein neues Passwort festlegen.",
      "Sie haben den Link nicht angefordert? Dann ignorieren Sie diese E-Mail einfach; ohne Klick passiert nichts.",
      "",
      "Viele Grüße",
      "NARLI DIGITAL",
      "Süleyman Serhan Narlı · Am Sportplatz 2 · 15366 Hoppegarten",
      "info@narli-digital.de · +49 152 57848836",
    ].join("\r\n"),
  };
}

/** What the browser sees of an address's projects (never their keys) and of the account. */
export function accountView(email, projects, currentId, user = {}) {
  return {
    email,
    hasPassword: Boolean(user.hasPassword),
    google: Boolean(user.google),
    projects: projects.map(({ id, status, prompts, plan, updatedAt, brief, versions }) => ({
      id, paid: isPaidStatus(status), status, prompts, plan, updatedAt, brief, versions, current: id === currentId,
    })),
  };
}

/** Opens `target` (an entry of studioAccountProjects) in this browser: the project's view and its cookie. */
async function opened(env, url, email, projects, target) {
  const project = target ? await desk(env).studioProject(target.id, target.key) : null;
  const user = await desk(env).studioUserView(email);
  return {
    body: {
      project: project ? clientView(project, target, url.origin, env) : null,
      offer: offer(env),
      account: accountView(email, projects, project ? target.id : null, user),
      methods: methods(env),
    },
    cookies: project ? [projectCookie(target, url.hostname)] : [],
  };
}

/**
 * Signs this browser in as `email`: a new session, the browser's project (and `alsoProject`, proven earlier) saved
 * under the address. A checkout link prefers the original draft, even if another tab opened a different project.
 */
async function signIn(request, env, url, email, { alsoProject = "", after = null, extra = {} } = {}) {
  const session = newToken();
  await desk(env).saveStudioLogin({ hash: await loginHash(session), kind: "session", email, expiresAt: Date.now() + SESSION_DAYS * DAY });
  if (alsoProject) await desk(env).attachStudioProject(alsoProject, email);
  const current = readProjectCookie(request);
  if (current) await desk(env).attachStudioProject(current.id, email, { key: current.key });
  const projects = await desk(env).studioAccountProjects(email);
  const checkoutId = after?.next === "checkout" ? alsoProject : "";
  const target = projects.find((p) => p.id === checkoutId) || projects.find((p) => p.id === current?.id) || projects[0] || null;
  const { body, cookies } = await opened(env, url, email, projects, target);
  // Never apply a selection meant for a missing or inaccessible draft to another project.
  if (after && (!checkoutId || body.project?.ref === checkoutId)) body.after = after;
  return { body: { ...body, ...extra }, cookies: [accountCookie(session, url.hostname), ...cookies] };
}

const addressCounter = async (scope, email) => `${scope}:${(await sha256Hex(`${scope}:${email}`)).slice(0, 24)}`;

/** Only navigation and package choices survive a tab change. No URLs, contact details or order consents. */
function loginDestination(after) {
  if (after?.next === "panel") return { next: "panel" };
  if (after?.next !== "checkout" || typeof after.plan !== "string" || !Object.hasOwn(PLANS, after.plan)
    || typeof after.social !== "boolean" || !Array.isArray(after.channels)) return null;
  const channels = after.social ? [...new Set(after.channels.filter((name) => SOCIAL_CHANNELS.includes(name)))] : [];
  return { next: "checkout", plan: after.plan, social: after.social, channels };
}

async function requestLink(request, env, deps, url) {
  const body = await readBody(request, 2000);
  const email = cleanEmail(body?.email);
  if (!isEmail(email)) return json({ error: "email" }, 422);
  if (!env.MAIL || !env.CONTACT_FROM || !deps?.EmailMessage) return json({ error: "mail" }, 503);
  if (!(await perIpHour(request, env, "studio-login", MAILS_PER_IP_HOUR))
    || !(await desk(env).allow(await addressCounter("studio-login", email), MAILS_PER_ADDRESS_HOUR))
    || !(await desk(env).allowToday("studio-login-mails", MAILS_PER_DAY))) {
    return json({ error: "rate" }, 429);
  }
  // The project of this browser goes with the link, so it is saved even when the link is opened on another device.
  const current = readProjectCookie(request);
  const projectId = current && (await desk(env).studioProject(current.id, current.key)) ? current.id : "";
  const token = newToken();
  await desk(env).saveStudioLogin({
    hash: await loginHash(token), kind: "link", email, projectId, expiresAt: Date.now() + LINK_MINUTES * 60_000,
    after: loginDestination(body.after),
  });
  const mail = loginMail(`${url.origin}/website-studio#anmelden=${token}`);
  try {
    const raw = plainMail({ from: env.CONTACT_FROM, fromName: "NARLI DIGITAL Website-Studio", to: email, replyTo: env.REPLY_TO || env.CONTACT_FROM, ...mail });
    await env.MAIL.send(new deps.EmailMessage(env.CONTACT_FROM, email, raw));
  } catch (error) {
    console.error("studio: sign-in e-mail failed:", error?.message || String(error));
    return json({ error: "mail" }, 502);
  }
  return json({ ok: true, minutes: LINK_MINUTES });
}

async function confirmLink(request, env, url) {
  const body = await readBody(request, 2000);
  if (!isToken(body?.token) || !(await perIpHour(request, env, "studio-confirm", 30))) return json({ error: "expired" }, 410);
  const link = await desk(env).useStudioLink(await loginHash(body.token));
  if (!link) return json({ error: "expired" }, 410);
  const { cleared, created } = await desk(env).verifyStudioUser({ email: link.email });
  const { body: result, cookies } = await signIn(request, env, url, link.email, {
    alsoProject: link.projectId, after: loginDestination(link.after), extra: { passwordCleared: cleared, accountCreated: created },
  });
  return json(result, 200, cookies);
}

async function register(request, env, url) {
  const body = await readBody(request, 2000);
  const email = cleanEmail(body?.email);
  if (!isEmail(email)) return json({ error: "email" }, 422);
  if (!validPassword(body?.password)) return json({ error: "password" }, 422);
  if (!(await perIpHour(request, env, "studio-register", 10))) return json({ error: "rate" }, 429);
  const created = await desk(env).registerStudioUser({ email, password: body.password });
  if (created.error) return json({ error: created.error }, 409);
  const { body: result, cookies } = await signIn(request, env, url, email);
  return json(result, 200, cookies);
}

async function passwordLogin(request, env, url) {
  const body = await readBody(request, 2000);
  const email = cleanEmail(body?.email);
  if (!isEmail(email) || typeof body?.password !== "string" || body.password.length > MAX_PASSWORD) return json({ error: "wrong" }, 401);
  if (!(await perIpHour(request, env, "studio-password", 20))
    || !(await desk(env).allow(await addressCounter("studio-password", email), 10))) {
    return json({ error: "rate" }, 429);
  }
  if (!(await desk(env).checkStudioPassword({ email, password: body.password }))) return json({ error: "wrong" }, 401);
  const { body: result, cookies } = await signIn(request, env, url, email);
  return json(result, 200, cookies);
}

async function changePassword(request, env) {
  const email = await accountEmail(request, env);
  if (!email) return json({ error: "signed_out" }, 401);
  const body = await readBody(request, 2000);
  if (!validPassword(body?.password)) return json({ error: "password" }, 422);
  if (!(await perIpHour(request, env, "studio-password-set", 10))) return json({ error: "rate" }, 429);
  await desk(env).setStudioPassword({ email, password: body.password });
  return json({ ok: true });
}

// ---------- Google (OAuth 2.0 code flow; the ID token comes straight from Google's token endpoint over TLS) ----------

const googleRedirect = (url) => `${url.origin}/api/website-studio/google/callback`;

function googleCookie(value, host, maxAge = 600) {
  const domain = /(^|\.)narli-digital\.de$/.test(host) ? "; Domain=narli-digital.de" : "";
  return `${GOOGLE_COOKIE}=${value}; Path=/api/website-studio/google; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax${domain}`;
}

async function googleStart(request, env, url) {
  if (!googleOn(env) || !(await perIpHour(request, env, "studio-google", 30))) return redirect("/website-studio#konto=fehler");
  const state = newToken();
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, redirect_uri: googleRedirect(url), response_type: "code", scope: "openid email",
    state, nonce: state, prompt: "select_account",
  });
  return redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`, [googleCookie(state, url.hostname)]);
}

/** The claims of an ID token (payload only: it came straight from Google over TLS, so no signature check is needed). */
export function idTokenClaims(token) {
  try {
    const part = String(token).split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part.padEnd(part.length + ((4 - (part.length % 4)) % 4), "=")), (c) => c.charCodeAt(0))));
  } catch {
    return null;
  }
}

export function checkGoogleClaims(claims, { clientId, nonce, now = Date.now() }) {
  if (!claims || claims.aud !== clientId || !GOOGLE_ISSUERS.includes(claims.iss) || claims.nonce !== nonce) return null;
  if (!(Number(claims.exp) * 1000 > now) || claims.email_verified !== true || typeof claims.sub !== "string" || !claims.sub) return null;
  const email = cleanEmail(claims.email);
  return isEmail(email) ? { email, sub: claims.sub } : null;
}

async function googleCallback(request, env, url) {
  const fail = redirect("/website-studio#konto=fehler", [googleCookie("", url.hostname, 0)]);
  const state = (request.headers.get("Cookie") || "").match(new RegExp(`(?:^|;\\s*)${GOOGLE_COOKIE}=([0-9a-f]{48})`))?.[1];
  const code = url.searchParams.get("code");
  if (!googleOn(env) || !state || url.searchParams.get("state") !== state || !code) return fail;
  let claims = null;
  try {
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: googleRedirect(url), grant_type: "authorization_code",
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data?.error_description || data?.error || `google ${response.status}`);
    claims = checkGoogleClaims(idTokenClaims(data.id_token), { clientId: env.GOOGLE_CLIENT_ID, nonce: state });
  } catch (error) {
    console.error("studio: Google sign-in failed:", error?.message || String(error));
  }
  if (!claims) return fail;
  // A Google account we know keeps its address here, even if its Gmail address changed since.
  const email = (await desk(env).studioUserByGoogle(claims.sub)) || claims.email;
  const { created } = await desk(env).verifyStudioUser({ email, googleSub: claims.sub });
  const { cookies } = await signIn(request, env, url, email);
  return redirect(created ? "/website-studio#konto=google-neu" : "/website-studio#konto=google", [...cookies, googleCookie("", url.hostname, 0)]);
}

// ---------- the account ----------

async function account(request, env) {
  const email = await accountEmail(request, env);
  if (!email) return json({ account: null, methods: methods(env) });
  const current = readProjectCookie(request);
  if (current) await desk(env).attachStudioProject(current.id, email, { key: current.key });
  const projects = await desk(env).studioAccountProjects(email);
  const user = await desk(env).studioUserView(email);
  return json({ account: accountView(email, projects, projects.some((p) => p.id === current?.id) ? current.id : null, user), methods: methods(env) });
}

// ---------- the customer panel (/kundenbereich) ----------

async function panel(request, env) {
  const email = await accountEmail(request, env);
  if (!email) return json({ account: null });
  const { orders, drafts } = await desk(env).studioPanel(email);
  return json({
    account: { email },
    orders: orders.map((o) => ({ ...o, planName: PLANS[o.plan]?.label || o.plan })),
    drafts,
    renewalCents: RENEWAL_CENTS,
  });
}

const PORTAL_SETTING = "stripe_portal_configuration";

/**
 * Our own configuration of Stripe's customer portal (the Stripe account is shared with another app): invoices,
 * payment method, cancelling the Social Media subscription at the end of the paid month. Made once, then kept.
 */
async function portalConfiguration(env) {
  const saved = await desk(env).studioSetting(PORTAL_SETTING);
  if (saved) return saved;
  const created = await stripe(env, "POST", "billing_portal/configurations", {
    business_profile: { headline: "NARLI DIGITAL Website-Studio", privacy_policy_url: "https://www.narli-digital.de/datenschutz", terms_of_service_url: "https://www.narli-digital.de/agb" },
    default_return_url: PANEL_URL,
    features: {
      invoice_history: { enabled: "true" },
      payment_method_update: { enabled: "true" },
      customer_update: { enabled: "true", allowed_updates: ["address", "tax_id"] },
      subscription_cancel: { enabled: "true", mode: "at_period_end", proration_behavior: "none" },
      subscription_update: { enabled: "false" },
    },
    metadata: { app: "narli-studio" },
  });
  await desk(env).setStudioSetting(PORTAL_SETTING, created.id);
  return created.id;
}

async function billing(request, env) {
  const email = await accountEmail(request, env);
  if (!email) return json({ error: "signed_out" }, 401);
  if (!env.STRIPE_SECRET_KEY) return json({ error: "unavailable" }, 503);
  const body = await readBody(request, 2000);
  const { orders } = await desk(env).studioPanel(email);
  const order = orders.find((o) => o.id === body?.id);
  if (!order) return json({ error: "not_found" }, 404);
  if (!(await perIpHour(request, env, "studio-billing", 20))) return json({ error: "rate" }, 429);
  try {
    let customer = (await desk(env).studioSite(order.id))?.customer || "";
    if (!customer) {
      // Orders from before we kept the customer: Stripe knows it from the Checkout session.
      const checkoutId = await desk(env).studioCheckoutId(order.id);
      const session = checkoutId ? await stripe(env, "GET", `checkout/sessions/${encodeURIComponent(checkoutId)}`) : null;
      customer = typeof session?.customer === "string" ? session.customer : "";
      if (customer) await desk(env).setStudioCustomer(order.id, customer);
    }
    if (!customer) return json({ error: "no_customer" }, 404);
    const portal = await stripe(env, "POST", "billing_portal/sessions", {
      customer, return_url: PANEL_URL, configuration: await portalConfiguration(env), locale: "de",
    });
    return json({ url: portal.url });
  } catch (error) {
    console.error("studio: opening the customer portal failed:", error?.message || String(error));
    return json({ error: "stripe" }, 502);
  }
}

async function openProject(request, env, url) {
  const email = await accountEmail(request, env);
  if (!email) return json({ error: "signed_out" }, 401);
  const body = await readBody(request, 2000);
  const projects = await desk(env).studioAccountProjects(email);
  const target = projects.find((p) => p.id === body?.id);
  if (!target) return json({ error: "not_found" }, 404);
  const { body: result, cookies } = await opened(env, url, email, projects, target);
  return json(result, 200, cookies);
}

async function logout(request, env, url) {
  const token = readAccountCookie(request);
  if (token) await desk(env).endStudioSession(await loginHash(token));
  return json({ ok: true }, 200, [accountCookie("", url.hostname, 0), clearProjectCookie(url.hostname)]);
}

/** Answers the account paths, or null for any other path. */
export async function handleStudioAccount(request, env, deps, allowedOrigins) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  if (!ROUTES.includes(path)) return null;
  if (!env.SUPPORT) return json({ error: "unavailable" }, 503);
  if (request.method === "GET") {
    if (path === "/api/website-studio/account") return account(request, env);
    if (path === "/api/website-studio/panel") return panel(request, env);
    if (path === "/api/website-studio/google") return googleStart(request, env, url);
    if (path === "/api/website-studio/google/callback") return googleCallback(request, env, url);
    return json({ error: "method" }, 405);
  }
  if (!allowedOrigins.has(request.headers.get("Origin"))) return json({ error: "origin" }, 403);
  if (request.method !== "POST") return json({ error: "method" }, 405);
  if (path === "/api/website-studio/login") return requestLink(request, env, deps, url);
  if (path === "/api/website-studio/login/confirm") return confirmLink(request, env, url);
  if (path === "/api/website-studio/register") return register(request, env, url);
  if (path === "/api/website-studio/password-login") return passwordLogin(request, env, url);
  if (path === "/api/website-studio/password") return changePassword(request, env);
  if (path === "/api/website-studio/account/open") return openProject(request, env, url);
  if (path === "/api/website-studio/panel/billing") return billing(request, env);
  if (path === "/api/website-studio/logout") return logout(request, env, url);
  return json({ error: "method" }, 405);
}
