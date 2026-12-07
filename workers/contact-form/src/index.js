// Cloudflare Worker for NARLI DIGITAL mail:
// - fetch: the request forms, POST https://www.narli-digital.de/api/contact. Checks the request,
//   filters bots, limits requests per IP and sends the message as an e-mail via Cloudflare Email
//   Routing to our inbox. Form messages are not stored. Personal data is never logged.
// - fetch: the help chat, /api/support, /admin/destek and /api/admin/support (support-routes.js),
//   with its conversations in the SupportDesk Durable Object (support-desk.js).
// - fetch: the Website-Studio, /api/website-studio and the preview frame /studio-frame (studio.js), the
//   visitor's project, free prompts and Stripe payment (studio-shop.js), the owner's order list
//   /admin/destek/studio (studio-admin.js).
// - email: incoming mail for info@ (forward; keep what the inbox refuses, see inbox.js).
import { EmailMessage } from "cloudflare:email";
import { handleIncoming } from "./inbox.js";
import { buildEmail, looksLikeBot, validate } from "./message.js";
import { handleSupport } from "./support-routes.js";
import { handleStudio } from "./studio.js";
import { handleStudioAdmin } from "./studio-admin.js";
import { adminToWww } from "./bare-domain.js";

export { SupportDesk } from "./support-desk.js";

const ALLOWED_ORIGINS = new Set(["https://www.narli-digital.de", "https://narli-digital.de"]);
const MAX_BYTES = 20_000;

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });

export default {
  async fetch(request, env, ctx) {
    const moved = adminToWww(request);
    if (moved) return moved;

    const studio = await handleStudio(request, env, ALLOWED_ORIGINS, ctx, { EmailMessage });
    if (studio) return studio;

    const studioAdmin = await handleStudioAdmin(request, env);
    if (studioAdmin) return studioAdmin;

    const support = await handleSupport(request, env, ctx);
    if (support) return support;

    if (request.method !== "POST") return json({ ok: false, error: "method" }, 405, { Allow: "POST" });
    if (!ALLOWED_ORIGINS.has(request.headers.get("Origin"))) return json({ ok: false, error: "origin" }, 403);
    if (!(request.headers.get("Content-Type") || "").toLowerCase().startsWith("application/json")) {
      return json({ ok: false, error: "type" }, 415);
    }
    if (Number(request.headers.get("Content-Length") || 0) > MAX_BYTES) return json({ ok: false, error: "size" }, 413);

    const text = await request.text();
    if (text.length > MAX_BYTES) return json({ ok: false, error: "size" }, 413);
    let input;
    try {
      input = JSON.parse(text);
    } catch {
      return json({ ok: false, error: "json" }, 400);
    }

    // Bots get a normal "ok" so they have nothing to learn from; nothing is sent.
    if (looksLikeBot(input)) return json({ ok: true });

    if (env.LIMITER) {
      const { success } = await env.LIMITER.limit({ key: request.headers.get("CF-Connecting-IP") || "unknown" });
      if (!success) return json({ ok: false, error: "rate" }, 429);
    }

    const { form, errors } = validate(input);
    if (errors.length) return json({ ok: false, error: "invalid", fields: errors }, 422);
    if (!env.CONTACT_TO || !env.CONTACT_FROM) return json({ ok: false, error: "config" }, 500);

    try {
      const raw = buildEmail({ form, from: env.CONTACT_FROM, to: env.CONTACT_TO });
      await env.MAIL.send(new EmailMessage(env.CONTACT_FROM, env.CONTACT_TO, raw));
    } catch (error) {
      console.error("contact form: sending failed:", error?.message || String(error));
      return json({ ok: false, error: "send" }, 502);
    }
    return json({ ok: true });
  },

  async email(message, env) {
    await handleIncoming(message, env, { EmailMessage });
  },
};
