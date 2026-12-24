// Website-Studio (v0-style), the server side.
//   POST /api/website-studio            {mode: "create", brief} | {mode: "edit", html, instruction}
//                                       | {mode: "part", html: <element>, instruction, page: <page html>}
//                                       -> streamed plain text: the model's HTML as it is written
//   POST /api/website-studio/save       {html} -> {link}: keeps a design for the offer request (90 days)
//   GET  /studio-frame                  the preview frame (Tailwind in the browser, no inline scripts)
//   GET  /studio-frame?d=<id>&k=<key>   a saved design, for the owner and the customer
//   …/project, /checkout, /handoff, /stripe-webhook: the visitor's project and payment (studio-shop.js)
//   …/login, /account, /logout: saving projects under an e-mail address, sign-in by link (studio-account.js)
// Every AI call passes limits counted in the SupportDesk Durable Object: per hashed IP address and hour,
// per project (FREE_PROMPTS before payment, when payment is on), and for free prompts in total per day
// (STUDIO_DAILY_LIMIT) and per IP address and day.
import { extractHtml } from "../../../website-studio-core.mjs";
import { desk } from "./desk.js";
import { MAX_PAGE_HTML, MAX_PART_HTML, stripDesign } from "./studio-html.js";
import { handleStudioAccount } from "./studio-account.js";
import { chargePrompt, freeIpAllowed, handleStudioShop } from "./studio-shop.js";
import { isToken, newToken, randomHex, sha256Hex } from "./support-core.js";

export { MAX_PAGE_HTML, MAX_PART_HTML, stripDesign };

export const STUDIO_MODEL = "@cf/deepseek-ai/deepseek-v4.1-flash-1017";
export const FALLBACK_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
export const MAX_BRIEF = 1200;
export const MAX_INSTRUCTION = 800;
/** Room for the whole answer: one that reaches the limit is cut off, so the visitor gets nothing. Measured in December
 *  2026: a page takes 5,300 to 12,500 tokens, and an edit writes the whole page again. */
export const MAX_TOKENS = { create: 20_000, edit: 20_000, part: 5_000 };
const FALLBACK_MAX_TOKENS = 8_000;
const PER_IP_HOUR = 20;
const DEFAULT_DAILY_LIMIT = 80;
const DESIGN_ID = /^[0-9a-z]{6,10}-[0-9a-f]{12}$/;
const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };

/** Our own photos, served from this site. Each may only appear on pages about what it shows: the words in `fits`
 *  (German, English, Turkish stems) decide, not the model, so an education site never gets the bread. */
export const STUDIO_IMAGES = {
  "/assets/website-draft/bakery.webp": {
    text: "Sauerteigbrot auf einem Holztisch",
    fits: ["bäck", "backstube", "brot", "brötchen", "konditor", "café", "cafe", "kaffee", "kuchen", "torte", "patisserie", "bakery", "bread", "fırın", "ekmek", "pastane"],
  },
  "/assets/website-draft/workshop.webp": {
    text: "Maßgefertigte Holzschränke in einer Werkstatt",
    fits: ["schreiner", "tischler", "holz", "möbel", "innenausbau", "zimmerei", "küchenbau", "carpenter", "joiner", "woodwork", "furniture", "marangoz", "mobilya", "ahşap"],
  },
  "/assets/website-draft/studio.webp": {
    text: "Yogamatten in einem hellen Raum",
    fits: ["yoga", "pilates", "meditation", "achtsamkeit", "wellness", "physio", "krankengymnastik", "rückentraining", "massage", "meditasyon", "fizyoterapi", "masaj"],
  },
};

const visibleText = (html) => String(html || "").replace(/<[^>]*>/g, " ");

/** The photos that fit the request: the brief, or the instruction and the page's visible text (not its alt texts). */
export function studioImages(input) {
  const text = (input.mode === "create" ? input.brief : `${input.instruction} ${visibleText(input.mode === "part" ? input.page : input.html)}`).toLowerCase();
  return Object.entries(STUDIO_IMAGES)
    .filter(([, image]) => image.fits.some((word) => text.includes(word)))
    .map(([url, image]) => [url, image.text]);
}

function imageRule(images) {
  return images.length
    ? `Bilder: Du darfst nur diese Fotos verwenden, und nur dort, wo sie zum Inhalt passen: ${images.map(([url, text]) => `${url} (${text})`).join("; ")}. Andere Bildadressen gibt es nicht. Jedes Bild bekommt einen alt-Text.`
    : "Bilder: Für dieses Unternehmen gibt es keine passenden Fotos. Verwende keine <img>-Elemente; gestalte stattdessen mit Farbflächen, Verläufen und einfachen Inline-SVG-Icons.";
}

const RULES_BEFORE_IMAGES = [
  "Du bist ein erfahrener Webdesigner und baust deutschsprachige Websites für kleine Unternehmen mit Tailwind CSS (Version 4, Utility-Klassen).",
  "Antworte ausschließlich mit HTML für den Inhalt des <body>: kein <html>, <head>, <body>, kein Markdown, keine Erklärungen, kein JavaScript, keine Event-Attribute.",
  "Gestalte modern, hochwertig und abwechslungsreich: großzügiger Weißraum, klare Typografie, eine passende Farbwelt (Tailwind-Farben), abgerundete Karten, dezente Schatten, sinnvolle Abschnitte. Die Seite muss auf dem Handy gut aussehen (responsive Klassen wie md: und lg:). In der Kopfzeile darf sich auf dem Handy nichts überlappen: Navigation erst ab md: zeigen, der Button bekommt shrink-0, der Name auf dem Handy eine kleinere Schrift (z. B. text-lg md:text-2xl).",
  "Aufbau einer Startseite: Kopfzeile mit Name und Navigation (Anker-Links auf die Abschnitte), Hero mit Überschrift, Einleitung und Button, dann passende Abschnitte (z. B. Leistungen, Vorteile, Ablauf, Über uns, Öffnungszeiten und Anfahrt, Kontakt mit einfachem Formular) und eine Fußzeile mit Links Impressum und Datenschutz. Jeder Abschnitt hat eine id.",
];
const RULES_AFTER_IMAGES = [
  "Fakten nur aus der Beschreibung: Erfinde keine Telefonnummern, E-Mail-Adressen, Adressen, Preise, Öffnungszeiten, Kundenstimmen, Bewertungen, Auszeichnungen, Zahlen oder Qualifikationen. Wo solche Angaben fehlen, schreibe einen sichtbaren Platzhalter in eckigen Klammern, z. B. [Telefonnummer] oder [Öffnungszeiten]. Was die Beschreibung nennt (etwa Öffnungszeiten oder Ort), verwendest du überall auf der Seite, nie einen Platzhalter dafür.",
  "Texte: freundlich, konkret, Sie-Form, keine Superlative wie die besten oder führend.",
];
const rules = (images) => [...RULES_BEFORE_IMAGES, imageRule(images), ...RULES_AFTER_IMAGES].join("\n");

export function prompts(input, images = studioImages(input)) {
  const RULES = rules(images);
  if (input.mode === "create") {
    return [
      { role: "system", content: RULES },
      { role: "user", content: `Erstelle die Startseite für dieses Unternehmen. Beschreibung:\n"""${input.brief}"""` },
    ];
  }
  if (input.mode === "edit") {
    return [
      { role: "system", content: `${RULES}\nDu bearbeitest eine bestehende Seite: Setze den Änderungswunsch um und behalte alles andere bei. Antworte mit dem vollständigen neuen HTML der Seite.` },
      { role: "user", content: `Aktuelle Seite:\n${input.html}\n\nÄnderungswunsch:\n"""${input.instruction}"""` },
    ];
  }
  return [
    { role: "system", content: `${RULES}\nDu bearbeitest genau ein Element einer bestehenden Seite. Antworte nur mit dem neuen HTML dieses einen Elements (gleiches äußeres Element), passend zum Stil der Seite.` },
    { role: "user", content: `Seite (zur Orientierung, gekürzt):\n${input.page.slice(0, 20_000)}\n\nElement, das geändert werden soll:\n${input.html}\n\nÄnderungswunsch:\n"""${input.instruction}"""` },
  ];
}

const clean = (value, max) => (typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim().slice(0, max) : "");

/** Checks a studio request; returns {input} or {error, status}. */
export function readStudioRequest(body) {
  const mode = body?.mode;
  if (mode === "create") {
    const brief = clean(body.brief, MAX_BRIEF);
    return brief.length >= 15 ? { input: { mode, brief } } : { error: "brief", status: 422 };
  }
  if (mode === "edit" || mode === "part") {
    const instruction = clean(body.instruction, MAX_INSTRUCTION);
    const html = typeof body.html === "string" ? body.html : "";
    if (instruction.length < 3) return { error: "instruction", status: 422 };
    if (!html.trim() || html.length > (mode === "part" ? MAX_PART_HTML : MAX_PAGE_HTML)) return { error: "html", status: 422 };
    const page = mode === "part" && typeof body.page === "string" ? body.page.slice(0, MAX_PAGE_HTML) : "";
    return { input: { mode, html, instruction, page } };
  }
  return { error: "mode", status: 422 };
}

/** The text in one server-sent event of Workers AI (old "response" or OpenAI-style deltas); never reasoning. */
export function eventText(data, strict = false) {
  if (!data || data === "[DONE]") return "";
  let value;
  try {
    value = JSON.parse(data);
  } catch {
    if (strict) throw new Error("Invalid AI stream event");
    return "";
  }
  const choice = value?.choices?.[0];
  if (strict && (value?.error || value?.errors?.length || value?.success === false ||
    ["length", "content_filter", "error"].includes(choice?.finish_reason ?? value?.finish_reason))) {
    throw new Error("Incomplete AI stream");
  }
  if (typeof value?.response === "string") return value.response;
  if (typeof choice?.delta?.content === "string") return choice.delta.content;
  if (typeof choice?.text === "string") return choice.text;
  return "";
}

/** Apply the editor's minimum size to pages, not to short replacements like a heading. */
function usableAnswer(answer, input) {
  const html = stripDesign(extractHtml(answer)).replace(/<!--[\s\S]*?-->/g, "").trim();
  if (!/<[a-z][\w-]*\b[^>]*>/i.test(html) || !html.endsWith(">")) return false;
  if (input.mode === "part") return input.page.length - input.html.length + html.length <= MAX_PAGE_HTML;
  const content = html.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "");
  return html.length >= 40 && html.length <= MAX_PAGE_HTML && /<\/[a-z][\w-]*\s*>/i.test(content)
    && Boolean(visibleText(content).trim() || /<(?:img|svg)\b/i.test(content));
}

/**
 * Stream each delta immediately. The optional v1 terminator lets the editor distinguish a complete
 * answer from a partial response even when a proxy turns a failed connection into a clean EOF.
 * The server settles a failed reservation before the browser can refresh the project's balance.
 */
export function textStream(sse, delivery) {
  const reader = sse.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = "";
  let answer = "";
  let cancelled = false;
  return new ReadableStream({
    async pull(controller) {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (cancelled) return;
          buffer += decoder.decode(value, { stream: !done });
          const lines = buffer.split(/\r?\n/);
          buffer = done ? "" : lines.pop();
          let chunk = "";
          for (const line of lines) {
            if (delivery && /^event:\s*error\s*$/i.test(line)) throw new Error("AI stream error");
            if (line.startsWith("data:")) chunk += eventText(line.slice(5).trim(), Boolean(delivery));
          }
          if (delivery) {
            answer += chunk;
            if (answer.length > MAX_PAGE_HTML + 4000 || (done && !usableAnswer(answer, delivery.input))) {
              throw new Error("Unusable AI answer");
            }
          }
          if (chunk) controller.enqueue(encoder.encode(chunk));
          if (done) {
            if (delivery?.marker) controller.enqueue(encoder.encode("\n<!--nd-studio:done-->"));
            controller.close();
          }
          if (done || chunk) return;
        }
      } catch (error) {
        if (cancelled) return;
        console.error("studio: answer failed:", delivery?.input.mode, answer.length, String(error?.message || error).slice(0, 200));
        reader.cancel().catch(() => {});
        await delivery?.refund();
        if (cancelled) return;
        if (delivery?.marker) controller.close();
        else controller.error(error);
      }
    },
    async cancel(reason) {
      cancelled = true;
      await Promise.all([delivery?.refund(), reader.cancel(reason).catch(() => {})]);
    },
  });
}

async function withinHour(request, env) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const hash = (await sha256Hex(`studio:${ip}`)).slice(0, 24);
  return desk(env).allow(`ip:studio:${hash}`, PER_IP_HOUR);
}

/** A redeemed invite has its own fixed project budget. The shared daily cap still applies. */
async function withinFreeLimits(request, env, invited) {
  if (!invited && !(await freeIpAllowed(request, env))) return "free_ip";
  const daily = Number(env.STUDIO_DAILY_LIMIT) > 0 ? Number(env.STUDIO_DAILY_LIMIT) : DEFAULT_DAILY_LIMIT;
  if (!(await desk(env).allowToday("studio-ai", daily))) return "daily";
  return "ok";
}

async function runModel(env, messages, mode) {
  const max_tokens = MAX_TOKENS[mode];
  const primary = env.STUDIO_MODEL || STUDIO_MODEL;
  try {
    return await env.AI.run(primary, { messages, stream: true, max_tokens, temperature: 0.6, reasoning_effort: "none" });
  } catch (error) {
    console.error("studio: primary model failed:", String(error?.message || error).slice(0, 200));
    return env.AI.run(FALLBACK_MODEL, { messages, stream: true, max_tokens: Math.min(max_tokens, FALLBACK_MAX_TOKENS), temperature: 0.6 });
  }
}

// ---------- the preview frame ----------

export const FRAME_CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'";

export function frameHtml(design = "") {
  return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Vorschau · NARLI DIGITAL Website-Studio</title>
<script src="/assets/website-studio/tailwind-browser-4.3.5.js"></script>
<script type="module" src="/website-studio-frame.mjs?v=3"></script>
</head>
<body>${design ? stripDesign(design) : ""}</body>
</html>`;
}

const frameResponse = (design, status = 200) =>
  new Response(frameHtml(design), {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": FRAME_CSP,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      ...NO_STORE,
    },
  });

// ---------- requests ----------

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...NO_STORE, ...headers } });

async function readJson(request, limit) {
  if (!(request.headers.get("Content-Type") || "").toLowerCase().startsWith("application/json")) return null;
  const text = await request.text();
  if (text.length > limit) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Answers the studio's paths, or null for any other path. `deps.EmailMessage` sends the owner's e-mails. */
export async function handleStudio(request, env, allowedOrigins, ctx, deps) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  const signIn = await handleStudioAccount(request, env, deps, allowedOrigins);
  if (signIn) return signIn;
  const shop = await handleStudioShop(request, env, ctx, deps, allowedOrigins);
  if (shop) return shop;

  if (path === "/studio-frame") {
    if (request.method !== "GET") return new Response(null, { status: 405 });
    const id = url.searchParams.get("d");
    const key = url.searchParams.get("k");
    if (!id) return frameResponse("");
    if (!DESIGN_ID.test(id) || !isToken(key) || !env.SUPPORT) return frameResponse("<p style=\"padding:2rem;font-family:sans-serif\">Entwurf nicht gefunden.</p>", 404);
    const design = await desk(env).design(id, key);
    return design ? frameResponse(design) : frameResponse("<p style=\"padding:2rem;font-family:sans-serif\">Entwurf nicht gefunden oder abgelaufen.</p>", 404);
  }

  if (path !== "/api/website-studio" && path !== "/api/website-studio/save") return null;
  if (request.method !== "POST") return json({ error: "method" }, 405, { Allow: "POST" });
  if (!allowedOrigins.has(request.headers.get("Origin"))) return json({ error: "origin" }, 403);
  if (!env.SUPPORT) return json({ error: "unavailable" }, 503);

  if (path === "/api/website-studio/save") {
    const body = await readJson(request, MAX_PAGE_HTML + 2000);
    const html = typeof body?.html === "string" ? body.html.trim() : "";
    if (!html || html.length > MAX_PAGE_HTML) return json({ error: "html" }, 422);
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const hash = (await sha256Hex(`studio-save:${ip}`)).slice(0, 24);
    if (!(await desk(env).allow(`ip:studio-save:${hash}`, 10))) return json({ error: "rate" }, 429);
    const id = `${Date.now().toString(36)}-${randomHex(6)}`;
    const key = newToken();
    await desk(env).saveDesign(id, key, stripDesign(html));
    return json({ link: `${url.origin}/studio-frame?d=${id}&k=${key}` });
  }

  if (env.STUDIO_AI_ENABLED !== "true" || !env.AI) return json({ error: "ai_disabled" }, 503);
  const body = await readJson(request, MAX_PAGE_HTML * 2 + 4000);
  const { input, error, status } = readStudioRequest(body);
  if (error) return json({ error }, status);
  if (!(await withinHour(request, env))) return json({ error: "rate" }, 429, { "Retry-After": "120" });

  // One prompt of the visitor's project (made now if there is none yet).
  const charge = await chargePrompt(request, env);
  const cookie = charge.cookie ? { "Set-Cookie": charge.cookie } : {};
  if (charge.error) return json({ error: charge.error }, charge.status, cookie);
  // A cancelled request can race an upstream error. They refer to the same reserved step.
  let refunding;
  const refund = () => {
    if (!refunding) {
      refunding = Promise.resolve().then(() => desk(env).refundStudioPrompt(charge.token.id));
      ctx?.waitUntil?.(refunding);
    }
    return refunding;
  };

  try {
    if (!charge.paid) {
      const limit = await withinFreeLimits(request, env, charge.invited);
      if (limit !== "ok") {
        await refund();
        return json({ error: limit }, limit === "free_ip" ? 402 : 429, { ...cookie, ...(limit === "daily" ? { "Retry-After": "3600" } : {}) });
      }
    }
    const images = studioImages(input);
    const stream = await runModel(env, prompts(input, images), input.mode);
    if (!(stream instanceof ReadableStream)) throw new Error("AI returned no stream");
    const marker = request.headers.get("X-Studio-Stream") === "v1";
    return new Response(textStream(stream, { input, marker, refund }), {
      headers: {
        "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff", ...NO_STORE, ...cookie,
        ...(marker ? { "X-Studio-Stream": "v1" } : {}),
        ...(charge.left == null ? {} : { "X-Studio-Left": String(charge.left) }),
        // The project this step was counted for: the tab sends it back with every request (see otherProject).
        "X-Studio-Project": charge.token.id,
        // The photos that may stay on the page; the studio replaces any other <img> by a placeholder.
        "X-Studio-Images": images.map(([url]) => url).join(" "),
      },
    });
  } catch (err) {
    console.error("studio: model failed:", String(err?.message || err).slice(0, 200));
    await refund();
    return json({ error: "unavailable" }, 502, cookie);
  }
}
