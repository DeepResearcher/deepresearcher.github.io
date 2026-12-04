// Website-Studio: save projects under an e-mail address and sign in with a link, no password. The free steps stay
// without sign-in; this only lets a visitor open the work on any device and keep several projects.
//   POST /api/website-studio/login           {email} -> a one-time link by e-mail (30 minutes) to /website-studio#anmelden=<token>
//   POST /api/website-studio/login/confirm   {token} -> signs in (session cookie, 180 days), saves the projects of
//                                            this browser and of the device the link was asked from under the address,
//                                            opens the project changed last
//   GET  /api/website-studio/account         {account: {email, projects} | null}
//   POST /api/website-studio/account/open    {id} -> opens one of the address's projects on this device
//   POST /api/website-studio/logout          ends the session and forgets the project in this browser
// The link is opened by the studio page and confirmed with a POST, so mail scanners that fetch links do not use it up.
// Paid projects are also found by the e-mail address given at Stripe.
import { desk } from "./desk.js";
import { isEmail } from "./message.js";
import { accountCookie, accountEmail, loginHash, readAccountCookie, SESSION_DAYS } from "./studio-session.js";
import {
  clearProjectCookie, clientView, isPaidStatus, offer, perIpHour, projectCookie, readBody, readProjectCookie,
} from "./studio-shop.js";
import { DAY, isToken, newToken, plainMail, sha256Hex } from "./support-core.js";

export const LINK_MINUTES = 30;
/** Link e-mails: per address and hour, per IP address and hour, for everyone per day. */
const MAILS_PER_ADDRESS_HOUR = 3;
const MAILS_PER_IP_HOUR = 6;
const MAILS_PER_DAY = 200;

const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
const ROUTES = [
  "/api/website-studio/login", "/api/website-studio/login/confirm", "/api/website-studio/account",
  "/api/website-studio/account/open", "/api/website-studio/logout",
];

function json(body, status = 200, cookies = []) {
  const headers = new Headers({ "Content-Type": "application/json; charset=utf-8", ...NO_STORE });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(JSON.stringify(body), { status, headers });
}

export const cleanEmail = (value) => (typeof value === "string" ? value.trim().toLowerCase().slice(0, 200) : "");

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
      `Der Link gilt ${LINK_MINUTES} Minuten und nur einmal. Danach bleiben Sie in diesem Browser angemeldet, bis Sie sich abmelden.`,
      "Sie haben den Link nicht angefordert? Dann ignorieren Sie diese E-Mail einfach; ohne Klick passiert nichts.",
      "",
      "Viele Grüße",
      "NARLI DIGITAL",
      "Süleyman Serhan Narlı · Am Sportplatz 2 · 15366 Hoppegarten",
      "info@narli-digital.de · +49 152 57848836",
    ].join("\r\n"),
  };
}

/** What the browser sees of an address's projects (never their keys). */
export function accountView(email, projects, currentId) {
  return {
    email,
    projects: projects.map(({ id, status, prompts, plan, updatedAt, brief, versions }) => ({
      id, paid: isPaidStatus(status), status, prompts, plan, updatedAt, brief, versions, current: id === currentId,
    })),
  };
}

async function requestLink(request, env, deps, url) {
  const body = await readBody(request, 2000);
  const email = cleanEmail(body?.email);
  if (!isEmail(email)) return json({ error: "email" }, 422);
  if (!env.MAIL || !env.CONTACT_FROM || !deps?.EmailMessage) return json({ error: "mail" }, 503);
  const addressHash = (await sha256Hex(`studio-login-mail:${email}`)).slice(0, 24);
  if (!(await perIpHour(request, env, "studio-login", MAILS_PER_IP_HOUR))
    || !(await desk(env).allow(`studio-login:${addressHash}`, MAILS_PER_ADDRESS_HOUR))
    || !(await desk(env).allowToday("studio-login-mails", MAILS_PER_DAY))) {
    return json({ error: "rate" }, 429);
  }
  // The project of this browser goes with the link, so it is saved even when the link is opened on another device.
  const current = readProjectCookie(request);
  const projectId = current && (await desk(env).studioProject(current.id, current.key)) ? current.id : "";
  const token = newToken();
  await desk(env).saveStudioLogin({ hash: await loginHash(token), kind: "link", email, projectId, expiresAt: Date.now() + LINK_MINUTES * 60_000 });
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

/** Opens `target` (an entry of studioAccountProjects) in this browser: the project's view and its cookie. */
async function opened(env, url, email, projects, target) {
  const project = target ? await desk(env).studioProject(target.id, target.key) : null;
  return {
    body: { project: project ? clientView(project, target, url.origin, env) : null, offer: offer(env), account: accountView(email, projects, project ? target.id : null) },
    cookies: project ? [projectCookie(target, url.hostname)] : [],
  };
}

async function confirmLink(request, env, url) {
  const body = await readBody(request, 2000);
  if (!isToken(body?.token) || !(await perIpHour(request, env, "studio-confirm", 30))) return json({ error: "expired" }, 410);
  const link = await desk(env).useStudioLink(await loginHash(body.token));
  if (!link) return json({ error: "expired" }, 410);
  const session = newToken();
  await desk(env).saveStudioLogin({ hash: await loginHash(session), kind: "session", email: link.email, expiresAt: Date.now() + SESSION_DAYS * DAY });
  if (link.projectId) await desk(env).attachStudioProject(link.projectId, link.email);
  const current = readProjectCookie(request);
  if (current) await desk(env).attachStudioProject(current.id, link.email, { key: current.key });
  const projects = await desk(env).studioAccountProjects(link.email);
  // Stay in the project of this browser when it is the address's; else the one changed last.
  const target = projects.find((p) => p.id === current?.id) || projects[0] || null;
  const { body: result, cookies } = await opened(env, url, link.email, projects, target);
  return json(result, 200, [accountCookie(session, url.hostname), ...cookies]);
}

async function account(request, env) {
  const email = await accountEmail(request, env);
  if (!email) return json({ account: null });
  const current = readProjectCookie(request);
  if (current) await desk(env).attachStudioProject(current.id, email, { key: current.key });
  const projects = await desk(env).studioAccountProjects(email);
  return json({ account: accountView(email, projects, projects.some((p) => p.id === current?.id) ? current.id : null) });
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

/** Answers the sign-in and account paths, or null for any other path. */
export async function handleStudioAccount(request, env, deps, allowedOrigins) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  if (!ROUTES.includes(path)) return null;
  if (!env.SUPPORT) return json({ error: "unavailable" }, 503);
  if (path === "/api/website-studio/account" && request.method === "GET") return account(request, env);
  if (!allowedOrigins.has(request.headers.get("Origin"))) return json({ error: "origin" }, 403);
  if (request.method !== "POST") return json({ error: "method" }, 405);
  if (path === "/api/website-studio/login") return requestLink(request, env, deps, url);
  if (path === "/api/website-studio/login/confirm") return confirmLink(request, env, url);
  if (path === "/api/website-studio/account/open") return openProject(request, env, url);
  if (path === "/api/website-studio/logout") return logout(request, env, url);
  return json({ error: "method" }, 405);
}
