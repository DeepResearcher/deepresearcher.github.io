// The help chat's requests (docs: README.md, "Help chat").
//   Visitor:  POST /api/support               first message (with e-mail address) -> conversation + key
//             GET  /api/support/<id>          the conversation (key in the x-support-token header)
//             POST /api/support/<id>          a further message
//   Owner:    /admin/destek                   inbox, signed in with an e-mailed link (no password)
//             /api/admin/support[/<id>]       list, read, answer, close, delete
import { EmailMessage } from "cloudflare:email";
import { ADMIN_CSS, ADMIN_JS, confirmLoginPage, inboxPage, loginPage, messagePage } from "./admin-page.js";
import {
  LOGIN_LINK_MINUTES, LOGIN_MAILS_PER_HOUR, MIN_FILL_MS, OWNER_MAILS_PER_HOUR, SESSION_DAYS, DAY,
  answerMail, answerMailParts, cleanLang, cleanSupportEmail, cleanSupportPage, cleanSupportText, gmailComposeUrl,
  isThreadId, isToken, loginMail, maskEmail, newToken, ownerMail, sha256Hex, supportRef, threadState, visitorView,
} from "./support-core.js";

const SITE_ORIGINS = ["https://www.narli-digital.de", "https://narli-digital.de"];
const COOKIE = "__Host-nd_chat";
const MAX_BYTES = 10_000;
const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
const ADMIN_HEADERS = {
  ...NO_STORE,
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "X-Frame-Options": "DENY",
  // Not "no-referrer": with it, browsers send "Origin: null" on form posts and the sign-in fails.
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...NO_STORE, ...headers } });
const html = (body, status = 200, headers = {}) =>
  new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8", ...ADMIN_HEADERS, ...headers } });

const allowedOrigin = (request, env) => {
  const origin = request.headers.get("Origin");
  return SITE_ORIGINS.includes(origin) || (env.DEV_ORIGIN && origin === env.DEV_ORIGIN);
};

/** The one Durable Object that keeps all conversations, in the EU. */
function desk(env) {
  let namespace = env.SUPPORT;
  try {
    if (typeof namespace.jurisdiction === "function") namespace = namespace.jurisdiction("eu");
  } catch {
    namespace = env.SUPPORT;
  }
  return namespace.get(namespace.idFromName("desk"));
}

async function readJson(request) {
  if (!(request.headers.get("Content-Type") || "").toLowerCase().startsWith("application/json")) return null;
  const text = await request.text();
  if (text.length > MAX_BYTES) return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

/** Per IP address and hour, counted in the Durable Object under a hash of the address (the LIMITER binding is used too when Cloudflare provides it). */
const HOURLY_PER_IP = { start: 6, support: 40, login: 5 };

async function withinRate(request, env, scope) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (env.LIMITER) {
    const { success } = await env.LIMITER.limit({ key: `${scope}:${ip}` });
    if (!success) return false;
  }
  const hash = (await sha256Hex(`${scope}:${ip}`)).slice(0, 24);
  return desk(env).allow(`ip:${scope}:${hash}`, HOURLY_PER_IP[scope] || 20);
}

async function send(env, from, to, raw) {
  await env.MAIL.send(new EmailMessage(from, to, raw));
}

/** E-mails the owner about a visitor message, after the response. */
function tellOwner(env, ctx, thread, message) {
  if (!env.CONTACT_TO || !env.CONTACT_FROM || !env.MAIL) return;
  const work = async () => {
    try {
      if (!(await desk(env).allow("owner", OWNER_MAILS_PER_HOUR))) {
        console.error(`help chat: owner e-mail skipped, more than ${OWNER_MAILS_PER_HOUR} this hour`);
        return;
      }
      await send(env, env.CONTACT_FROM, env.CONTACT_TO, ownerMail({ thread, message, from: env.CONTACT_FROM, to: env.CONTACT_TO }));
    } catch (error) {
      console.error("help chat: owner e-mail failed:", error?.message || String(error));
    }
  };
  ctx.waitUntil(work());
}

// ---------- visitor ----------

async function startConversation(request, env, ctx) {
  if (!allowedOrigin(request, env)) return json({ error: "origin" }, 403);
  const body = await readJson(request);
  // Bots: the hidden field filled in, or sent faster than a person writes.
  if (!body || body.website || !(Number(body.elapsed) >= MIN_FILL_MS)) return json({ error: "invalid" }, 400);
  const email = cleanSupportEmail(body.email);
  if (!email) return json({ error: "email" }, 400);
  const text = cleanSupportText(body.text);
  if (!text) return json({ error: "text" }, 400);
  if (!(await withinRate(request, env, "start"))) return json({ error: "too_many" }, 429);

  const { thread, key, message } = await desk(env).createThread({
    email, text, lang: cleanLang(body.lang), page: cleanSupportPage(body.page),
  });
  tellOwner(env, ctx, thread, message);
  return json({ thread: visitorView(thread), key }, 201);
}

async function visitorConversation(request, env, ctx, id) {
  const key = request.headers.get("x-support-token");
  if (!isThreadId(id) || !isToken(key)) return json({ error: "not_found" }, 404);
  if (request.method === "GET") {
    const thread = await desk(env).visitorThread(id, key);
    return thread ? json({ thread: visitorView(thread) }) : json({ error: "not_found" }, 404);
  }
  if (request.method !== "POST") return json({ error: "method" }, 405, { Allow: "GET, POST" });
  if (!allowedOrigin(request, env)) return json({ error: "origin" }, 403);
  const body = await readJson(request);
  const text = cleanSupportText(body?.text);
  if (!text) return json({ error: "text" }, 400);
  if (!(await withinRate(request, env, "support"))) return json({ error: "too_many" }, 429);
  const result = await desk(env).addCustomerMessage(id, key, text);
  if (result.error === "not_found") return json({ error: "not_found" }, 404);
  if (result.error) return json({ error: result.error, thread: visitorView(result.thread) }, result.error === "closed" ? 409 : 429);
  tellOwner(env, ctx, result.thread, result.message);
  return json({ thread: visitorView(result.thread) });
}

// ---------- owner ----------

function cookieToken(request) {
  const cookie = request.headers.get("Cookie") || "";
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([0-9a-f]{48})(?:;|$)`));
  return match ? match[1] : null;
}

async function signedIn(request, env) {
  const token = cookieToken(request);
  return Boolean(token && (await desk(env).hasSession(await sha256Hex(token))));
}

async function formToken(request) {
  if (!(request.headers.get("Content-Type") || "").toLowerCase().startsWith("application/x-www-form-urlencoded")) return null;
  const form = new URLSearchParams((await request.text()).slice(0, 2000));
  const token = form.get("t");
  return isToken(token) ? token : null;
}

async function sendLoginLink(request, env, url) {
  if (!allowedOrigin(request, env)) return html(messagePage("Olmadı", "Bu istek kabul edilmedi."), 403);
  if (!env.CONTACT_TO || !env.CONTACT_FROM || !env.MAIL) return html(messagePage("Olmadı", "E-posta ayarı eksik."), 500);
  if (!(await withinRate(request, env, "login")) || !(await desk(env).allow("login", LOGIN_MAILS_PER_HOUR))) {
    return html(messagePage("Biraz bekle", "Çok fazla giriş linki istendi. Bir saat sonra tekrar dene."), 429);
  }
  const token = newToken();
  await desk(env).saveLogin(await sha256Hex(token), "link", Date.now() + LOGIN_LINK_MINUTES * 60_000);
  const link = `${url.origin}/admin/destek/login?t=${token}`;
  try {
    await send(env, env.CONTACT_FROM, env.CONTACT_TO, loginMail({ link, from: env.CONTACT_FROM, to: env.CONTACT_TO }));
  } catch (error) {
    console.error("help chat: login e-mail failed:", error?.message || String(error));
    return html(messagePage("Olmadı", "Giriş linki gönderilemedi."), 502);
  }
  return html(messagePage("Link gönderildi", `E-postana bak (${maskEmail(env.CONTACT_TO)}). Link ${LOGIN_LINK_MINUTES} dakika geçerli.`));
}

async function finishLogin(request, env) {
  if (!allowedOrigin(request, env)) return html(messagePage("Olmadı", "Bu istek kabul edilmedi."), 403);
  const token = await formToken(request);
  if (!token || !(await desk(env).useLink(await sha256Hex(token)))) {
    return html(messagePage("Link geçersiz", "Bu link kullanılmış ya da süresi dolmuş. Yeni bir link iste.", { href: "/admin/destek", label: "Yeni link iste" }), 400);
  }
  const session = newToken();
  await desk(env).saveLogin(await sha256Hex(session), "session", Date.now() + SESSION_DAYS * DAY);
  return new Response(null, {
    status: 303,
    headers: {
      ...NO_STORE,
      Location: "/admin/destek",
      "Set-Cookie": `${COOKIE}=${session}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_DAYS * 86400}`,
    },
  });
}

async function logout(request, env) {
  const token = cookieToken(request);
  if (token && allowedOrigin(request, env)) await desk(env).endSession(await sha256Hex(token));
  return new Response(null, {
    status: 303,
    headers: { ...NO_STORE, Location: "/admin/destek", "Set-Cookie": `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0` },
  });
}

function adminView(thread) {
  return {
    id: thread.id, ref: supportRef(thread.id), email: thread.email, lang: thread.lang, page: thread.page,
    status: thread.status, state: threadState(thread), createdAt: thread.createdAt, updatedAt: thread.updatedAt,
    messages: thread.messages.map((m) => ({ id: m.id, from: m.from, text: m.text, at: m.at })),
  };
}

async function adminApi(request, env, id) {
  if (!(await signedIn(request, env))) return json({ error: "signed_out" }, 401);
  const store = desk(env);
  if (!id) {
    if (request.method !== "GET") return json({ error: "method" }, 405);
    return json({ threads: await store.listThreads() });
  }
  if (!isThreadId(id)) return json({ error: "not_found" }, 404);
  if (request.method === "GET") {
    const thread = await store.adminThread(id);
    return thread ? json(adminView(thread)) : json({ error: "not_found" }, 404);
  }
  if (!allowedOrigin(request, env)) return json({ error: "origin" }, 403);
  if (request.method === "DELETE") {
    await store.deleteThread(id);
    return json({ ok: true });
  }
  if (request.method !== "POST") return json({ error: "method" }, 405);
  const body = await readJson(request);
  if (body?.action === "close" || body?.action === "open") {
    await store.setStatus(id, body.action === "close" ? "closed" : "open");
    return json({ ok: true });
  }
  if (body?.action !== "reply") return json({ error: "action" }, 400);
  const text = cleanSupportText(body.text);
  if (!text) return json({ error: "text" }, 400);
  const result = await store.addTeamMessage(id, text);
  if (result.error) return json({ error: result.error }, 404);

  // Our answer also goes to the visitor by e-mail. Cloudflare may refuse addresses outside the
  // account's verified ones (see README); then the same e-mail is offered ready in Gmail.
  const full = await store.adminThread(id);
  let mail;
  try {
    await send(env, env.CONTACT_FROM, full.email, answerMail({ thread: full, text, key: full.key, from: env.CONTACT_FROM, replyTo: env.REPLY_TO || env.CONTACT_FROM }));
    mail = { sent: true };
  } catch (error) {
    const parts = answerMailParts({ thread: full, text, key: full.key });
    const reason = String(error?.message || error || "error").replace(/[^\w .:-]/g, "").slice(0, 120);
    console.error("help chat: answer e-mail failed:", reason);
    mail = { sent: false, error: reason, gmail: gmailComposeUrl({ to: full.email, subject: parts.subject, body: parts.plain }) };
  }
  return json({ thread: adminView(full), mail });
}

/** Answers the help chat's paths, or null for any other path. */
export async function handleSupport(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (path === "/api/support") {
    if (request.method !== "POST") return json({ error: "method" }, 405, { Allow: "POST" });
    if (!env.SUPPORT) return json({ error: "unavailable" }, 503);
    return startConversation(request, env, ctx);
  }
  const visitor = path.match(/^\/api\/support\/([^/]+)$/);
  if (visitor) return env.SUPPORT ? visitorConversation(request, env, ctx, visitor[1]) : json({ error: "unavailable" }, 503);

  const admin = path.match(/^\/api\/admin\/support(?:\/([^/]+))?$/);
  if (admin) return adminApi(request, env, admin[1]);

  if (path === "/admin/destek/app.js") return new Response(ADMIN_JS, { headers: { "Content-Type": "text/javascript; charset=utf-8", ...ADMIN_HEADERS } });
  if (path === "/admin/destek/app.css") return new Response(ADMIN_CSS, { headers: { "Content-Type": "text/css; charset=utf-8", ...ADMIN_HEADERS } });
  if (path === "/admin/destek/link" && request.method === "POST") return sendLoginLink(request, env, url);
  if (path === "/admin/destek/login") {
    if (request.method === "POST") return finishLogin(request, env);
    const token = url.searchParams.get("t");
    return isToken(token) ? html(confirmLoginPage(token)) : html(messagePage("Link geçersiz", "Bu link eksik.", { href: "/admin/destek", label: "Yeni link iste" }), 400);
  }
  if (path === "/admin/destek/logout" && request.method === "POST") return logout(request, env);
  if (path === "/admin/destek") {
    if (!env.SUPPORT) return html(messagePage("Kapalı", "Sohbet kutusu henüz kurulmadı."), 503);
    return (await signedIn(request, env)) ? html(inboxPage()) : html(loginPage(maskEmail(env.CONTACT_TO)));
  }
  if (path.startsWith("/admin/destek/") || path.startsWith("/api/admin/")) return json({ error: "not_found" }, 404);
  return null;
}
