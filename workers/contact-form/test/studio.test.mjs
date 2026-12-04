import { test } from "node:test";
import assert from "node:assert/strict";
import { eventText, FRAME_CSP, frameHtml, handleStudio, prompts, readStudioRequest, stripDesign, studioImages, textStream } from "../src/studio.js";
import { extractHtml } from "../../../website-studio-core.mjs";
import { fakeDesk } from "./fake-desk.mjs";

const origin = "https://www.narli-digital.de";
const origins = new Set([origin]);

const sse = (...parts) => new ReadableStream({
  start(controller) {
    const encoder = new TextEncoder();
    for (const part of parts) controller.enqueue(encoder.encode(part));
    controller.close();
  },
});

const post = (path, body, from = origin) => new Request(`${origin}${path}`, {
  method: "POST",
  headers: { Origin: from, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.9" },
  body: JSON.stringify(body),
});

test("checks the three kinds of studio requests", () => {
  assert.equal(readStudioRequest({ mode: "create", brief: "Bäckerei Morgenkruste in Potsdam, Sauerteigbrot." }).input.mode, "create");
  assert.equal(readStudioRequest({ mode: "create", brief: "kurz" }).error, "brief");
  assert.equal(readStudioRequest({ mode: "edit", html: "<h1>x</h1>", instruction: "grün" }).input.mode, "edit");
  assert.equal(readStudioRequest({ mode: "edit", html: "", instruction: "grün" }).error, "html");
  assert.equal(readStudioRequest({ mode: "part", html: "x".repeat(13_000), instruction: "kürzer" }).error, "html");
  assert.equal(readStudioRequest({ mode: "delete" }).error, "mode");
});

test("reads text from both kinds of Workers AI stream events and never the reasoning", () => {
  assert.equal(eventText('{"response":"<h1>"}'), "<h1>");
  assert.equal(eventText('{"choices":[{"delta":{"content":"Hallo"}}]}'), "Hallo");
  assert.equal(eventText('{"choices":[{"delta":{"reasoning_content":"denke"}}]}'), "");
  assert.equal(eventText("[DONE]"), "");
  assert.equal(eventText("kein json"), "");
});

test("turns server-sent events into the plain answer, also across chunk borders", async () => {
  const stream = textStream(sse('data: {"response":"<sec', 'tion>"}\n\ndata: {"choices":[{"delta":{"content":"Hallo"}}]}\n', "data: [DONE]\n"));
  const text = await new Response(stream).text();
  assert.equal(text, "<section>Hallo");
});

test("strips scripts, frames, event handlers and javascript: links from a design", () => {
  const clean = stripDesign('<h1 onclick="steal()">Hi</h1><script>alert(1)</script><iframe src="x"></iframe><a href="javascript:alert(1)">x</a><meta http-equiv="refresh" content="0">');
  assert.equal(clean.includes("<script"), false);
  assert.equal(clean.includes("alert(1)</script"), false);
  assert.equal(clean.includes("onclick"), false);
  assert.equal(clean.includes("<iframe"), false);
  assert.equal(clean.includes("javascript:"), false);
  assert.equal(clean.includes("<meta"), false);
  assert.match(clean, /<h1>Hi<\/h1>/);
});

test("the preview frame allows only our scripts and no connections or form posts", () => {
  assert.match(FRAME_CSP, /script-src 'self';/);
  assert.match(FRAME_CSP, /connect-src 'none'/);
  assert.match(FRAME_CSP, /form-action 'none'/);
  assert.match(FRAME_CSP, /frame-ancestors 'self'/);
  const page = frameHtml("<h1>Hallo</h1><script>bad()</script>");
  assert.match(page, /<script type="module" src="\/website-studio-frame\.mjs/);
  assert.match(page, /<body><h1>Hallo<\/h1><\/body>/);
});

test("serves the frame with its own CSP and saved designs only with the right key", async () => {
  const desk = fakeDesk();
  const env = { SUPPORT: desk.namespace };
  const frame = await handleStudio(new Request(`${origin}/studio-frame`), env, origins);
  assert.equal(frame.headers.get("Content-Security-Policy"), FRAME_CSP);
  const saved = await handleStudio(post("/api/website-studio/save", { html: "<h1>Mein Entwurf</h1><script>x()</script>" }), env, origins);
  const { link } = await saved.json();
  assert.match(link, /\/studio-frame\?d=[0-9a-z]+-[0-9a-f]{12}&k=[0-9a-f]{48}$/);
  const url = new URL(link);
  const view = await (await handleStudio(new Request(url), env, origins)).text();
  assert.match(view, /Mein Entwurf/);
  assert.equal(view.includes("x()"), false);
  url.searchParams.set("k", "0".repeat(48));
  assert.equal((await handleStudio(new Request(url), env, origins)).status, 404);
});

test("streams the model's answer and counts the call per IP and per day", async () => {
  const desk = fakeDesk();
  let seen;
  const env = {
    SUPPORT: desk.namespace,
    STUDIO_AI_ENABLED: "true",
    STUDIO_DAILY_LIMIT: "50",
    AI: { run: async (model, options) => { seen = { model, options }; return sse('data: {"response":"<header>Morgenkruste</header>"}\n\n', "data: [DONE]\n"); } },
  };
  const response = await handleStudio(post("/api/website-studio", { mode: "create", brief: "Bäckerei Morgenkruste in Potsdam mit Sauerteigbrot." }), env, origins);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "<header>Morgenkruste</header>");
  assert.equal(seen.model, "@cf/deepseek-ai/deepseek-v4.1-flash-1017");
  assert.equal(seen.options.stream, true);
  assert.match(seen.options.messages[1].content, /Morgenkruste/);
  assert.match(seen.options.messages[0].content, /\/assets\/website-draft\/bakery\.webp/);
  assert.doesNotMatch(seen.options.messages[0].content, /workshop\.webp|studio\.webp/);
  assert.equal(response.headers.get("X-Studio-Images"), "/assets/website-draft/bakery.webp");
  assert.match(desk.calls[0][1], /^ip:studio:[0-9a-f]{24}$/);
  assert.deepEqual(desk.calls[1], ["day", "studio-ai", 50]);
});

test("photos only where they fit: decided from the brief or the page's text, not from alt texts", () => {
  const names = (input) => studioImages(input).map(([url]) => url.split("/").pop());
  assert.deepEqual(names({ mode: "create", brief: "bana bir eğitim sitesi yap, reklam sitesi" }), []);
  assert.deepEqual(names({ mode: "create", brief: "Nachhilfe Lernwerk in Cottbus: Kurse für Schüler" }), []);
  assert.deepEqual(names({ mode: "create", brief: "Kfz-Werkstatt Müller in Cottbus" }), []);
  assert.deepEqual(names({ mode: "create", brief: "Bäckerei Morgenkruste: Sauerteigbrot" }), ["bakery.webp"]);
  assert.deepEqual(names({ mode: "create", brief: "Tischlerei Holzwerk: Möbel nach Maß" }), ["workshop.webp"]);
  assert.deepEqual(names({ mode: "create", brief: "Physiotherapie Bewegt, Krankengymnastik" }), ["studio.webp"]);
  // An education page that already shows the bread: its alt text does not make the bread fit.
  assert.deepEqual(names({ mode: "edit", html: '<h1>Lernwerk</h1><img src="/assets/website-draft/bakery.webp" alt="Sauerteigbrot">', instruction: "Mach die Farben wärmer" }), []);
  assert.deepEqual(names({ mode: "part", page: "<h1>Yogastudio Atemraum</h1>", html: "<img>", instruction: "anderes Bild" }), ["studio.webp"]);
  const rule = (input) => prompts(input)[0].content.split("\n").find((line) => line.startsWith("Bilder"));
  assert.match(rule({ mode: "create", brief: "Lernwerk Nachhilfe" }), /keine <img>-Elemente/);
  assert.doesNotMatch(rule({ mode: "create", brief: "Lernwerk Nachhilfe" }), /webp/);
});

test("falls back to Llama when the first model fails, and refuses without limits or from elsewhere", async () => {
  const models = [];
  const env = {
    SUPPORT: fakeDesk().namespace,
    STUDIO_AI_ENABLED: "true",
    AI: { run: async (model) => { models.push(model); if (models.length === 1) throw new Error("5007 paid access"); return sse('data: {"response":"<p>ok</p>"}\n'); } },
  };
  const ok = await handleStudio(post("/api/website-studio", { mode: "edit", html: "<h1>x</h1>", instruction: "grün" }), env, origins);
  assert.equal(await ok.text(), "<p>ok</p>");
  assert.deepEqual(models, ["@cf/deepseek-ai/deepseek-v4.1-flash-1017", "@cf/meta/llama-3.3-70b-instruct-fp8-fast"]);

  const limited = await handleStudio(post("/api/website-studio", { mode: "edit", html: "<h1>x</h1>", instruction: "grün" }), { ...env, SUPPORT: fakeDesk({ today: false }).namespace }, origins);
  assert.equal(limited.status, 429);
  assert.deepEqual(await limited.json(), { error: "daily" });
  assert.equal((await handleStudio(post("/api/website-studio", { mode: "edit", html: "<h1>x</h1>", instruction: "grün" }, "https://evil.example"), env, origins)).status, 403);
  assert.equal((await handleStudio(post("/api/website-studio", { mode: "edit", html: "<h1>x</h1>", instruction: "grün" }), { ...env, STUDIO_AI_ENABLED: "false" }, origins)).status, 503);
});

test("extracts the page from fenced, chatty or wrapped answers, also half-written ones", () => {
  assert.equal(extractHtml("Hier ist Ihre Seite:\n```html\n<header>A</header>\n```\nViel Spaß!"), "<header>A</header>");
  assert.equal(extractHtml("<!doctype html><html><head><title>x</title></head><body><main>B</main></body></html>"), "<main>B</main>");
  assert.equal(extractHtml("```html\n<header>noch nicht fertig"), "<header>noch nicht fertig");
});
