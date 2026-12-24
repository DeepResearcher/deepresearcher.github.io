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
  assert.match(page, /<script type="module" src="\/website-studio-frame\.mjs\?v=3"/);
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
    AI: { run: async (model, options) => { seen = { model, options }; return sse('data: {"response":"<header><h1>Bäckerei Morgenkruste</h1></header>"}\n\n', "data: [DONE]\n"); } },
  };
  const response = await handleStudio(post("/api/website-studio", { mode: "create", brief: "Bäckerei Morgenkruste in Potsdam mit Sauerteigbrot." }), env, origins);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "<header><h1>Bäckerei Morgenkruste</h1></header>");
  assert.equal(seen.model, "@cf/deepseek-ai/deepseek-v4.1-flash-1017");
  assert.equal(seen.options.stream, true);
  assert.match(seen.options.messages[1].content, /Morgenkruste/);
  assert.match(seen.options.messages[0].content, /\/assets\/website-draft\/bakery\.webp/);
  assert.doesNotMatch(seen.options.messages[0].content, /workshop\.webp|studio\.webp/);
  assert.equal(response.headers.get("X-Studio-Images"), "/assets/website-draft/bakery.webp");
  assert.match(desk.calls[0][1], /^ip:studio:[0-9a-f]{24}$/);
  assert.deepEqual(desk.calls[1], ["day", "studio-ai", 50]);
});

const completion = "\n<!--nd-studio:done-->";
const page = "<main><h1>Bäckerei Morgenkruste</h1><p>Willkommen!</p></main>";
const delta = (response) => `data: ${JSON.stringify({ response })}\n\n`;
const initial = { mode: "create", brief: "Bäckerei Morgenkruste in Potsdam." };

function streamingFixture() {
  const desk = fakeDesk();
  const background = [];
  const ctx = { waitUntil: (promise) => background.push(promise) };
  const env = {
    SUPPORT: desk.namespace, STUDIO_AI_ENABLED: "true",
    STRIPE_SECRET_KEY: "test", STRIPE_WEBHOOK_SECRET: "test",
  };
  let cookie = "";
  const send = async (stream, input = initial, marker = true) => {
    const request = post("/api/website-studio", input);
    if (cookie) request.headers.set("Cookie", cookie);
    if (marker) request.headers.set("X-Studio-Stream", "v1");
    const response = await handleStudio(request, { ...env, AI: { run: async () => stream } }, origins, ctx);
    cookie ||= response.headers.get("Set-Cookie").split(";")[0];
    return response;
  };
  const balance = async () => {
    const request = new Request(`${origin}/api/website-studio/project`, { headers: { Cookie: cookie } });
    return (await (await handleStudio(request, env, origins)).json()).project;
  };
  return { desk, send, balance, background };
}

test("v1 streams the preview immediately and commits only at the end, including short element changes", async () => {
  const { send, balance } = streamingFixture();
  let source;
  const result = await send(new ReadableStream({ start(c) { source = c; } }));
  assert.equal(result.headers.get("X-Studio-Stream"), "v1");
  const reader = result.body.getReader();
  const encode = (line) => new TextEncoder().encode(line);
  source.enqueue(encode(delta("<main>")));
  assert.equal(new TextDecoder().decode((await reader.read()).value), "<main>");
  source.enqueue(encode(delta(page.slice(6)) + "data: [DONE]\n"));
  source.close();
  const rest = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    rest.push(value);
  }
  assert.equal(Buffer.concat(rest).toString(), page.slice(6) + completion);
  const part = { mode: "part", page, html: "<p>Willkommen!</p>", instruction: "Kürzer" };
  const changed = await send(sse(delta("<p>Hallo!</p>")), part);
  assert.equal(await changed.text(), "<p>Hallo!</p>" + completion);
  assert.equal((await balance()).left, 1);
});

test("empty, malformed, truncated and unusable streams return the step before EOF, never a success marker", async () => {
  const { send, balance } = streamingFixture();
  for (const bad of [
    "", "data: [DONE]\n", 'data: {"error":"upstream failed"}\n', delta("  "),
    delta("Es tut mir leid, ich kann keine Website entwerfen."), delta("<h1>Zu kurz</h1>"),
    delta(page) + "data: broken\n", delta(page) + 'data: {"error":"interrupted"}\n',
    delta(page) + 'data: {"choices":[{"finish_reason":"length"}]}\n',
    delta("<main>" + "x".repeat(60_000) + "</main>"),
  ]) {
    const result = await send(sse(bad));
    assert.equal(result.status, 200);
    assert.equal((await result.text()).endsWith(completion), false);
    assert.equal((await balance()).left, 3);
  }
  const legacy = await send(sse("data: [DONE]\n"), initial, false);
  await assert.rejects(legacy.text(), /Unusable/);
  assert.equal((await balance()).left, 3);
});

test("cancellation during an upstream failure waits for one refund and leaves earlier successful steps intact", async () => {
  const { desk, send, balance, background } = streamingFixture();
  await (await send(sse(delta(page)))).text();
  const original = desk.stub.refundStudioPrompt;
  const started = Promise.withResolvers();
  const allow = Promise.withResolvers();
  let calls = 0;
  desk.stub.refundStudioPrompt = async (id) => {
    calls++;
    started.resolve();
    await allow.promise;
    return original(id);
  };
  let source;
  const failure = await send(new ReadableStream({ start(c) { source = c; } }));
  source.error(new Error("network"));
  await started.promise;
  const cancelling = failure.body.cancel();
  assert.equal((await balance()).left, 1);
  allow.resolve();
  await cancelling;
  assert.equal(calls, 1);
  assert.equal(background.length, 1);
  assert.equal((await balance()).left, 2);
});

test("a visitor cancelling a live preview returns the prompt and cancels the model reader", async () => {
  const { send, balance } = streamingFixture();
  let cancelled = false;
  const result = await send(new ReadableStream({
    start(c) { c.enqueue(new TextEncoder().encode(delta("<main>"))); },
    cancel() { cancelled = true; },
  }));
  const reader = result.body.getReader();
  await reader.read();
  await reader.cancel();
  assert.equal(cancelled, true);
  assert.equal((await balance()).left, 3);
});

test("the last free, invited or paid step can be retried after a failed stream", async () => {
  for (const kind of ["free", "invited", "paid"]) {
    const { desk, send, balance } = streamingFixture();
    await (await send(sse(delta(page)))).text();
    const id = (await balance()).ref;
    if (kind === "invited") {
      desk.sql.exec("INSERT INTO studio_invites (hash, expires_at, project_id) VALUES (?, ?, ?)", "test", Date.now() + 60_000, id);
    } else if (kind === "paid") {
      await desk.stub.markStudioPaid(id, { plan: "diy", social: "", email: "studio@example.com", amount: 3990, checkoutId: "cs_test_local" });
    }
    const { prompts, left } = await balance();
    desk.sql.exec("UPDATE projects SET prompts = ? WHERE id = ?", prompts + left - 1, id);
    const failed = await send(sse("data: [DONE]\n"));
    assert.equal(failed.headers.get("X-Studio-Left"), "0");
    assert.equal(await failed.text(), "");
    assert.equal((await balance()).left, 1, kind);
    assert.equal(await (await send(sse(delta(page)))).text(), page + completion);
    assert.equal((await balance()).left, 0, kind);
  }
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

test("the model gets room for a whole page: a real one took up to 12,500 tokens, an edit writes it again", async () => {
  const limits = {};
  const env = { SUPPORT: fakeDesk().namespace, STUDIO_AI_ENABLED: "true" };
  for (const input of [initial, { mode: "edit", html: page, instruction: "Kürzer" }, { mode: "part", page, html: "<p>Willkommen!</p>", instruction: "Kürzer" }]) {
    const AI = { run: async (model, options) => { limits[input.mode] = options.max_tokens; return sse(delta(page)); } };
    await (await handleStudio(post("/api/website-studio", input), { ...env, AI }, origins)).text();
  }
  assert.ok(limits.create >= 16_000 && limits.edit >= 16_000, JSON.stringify(limits));
  // An element may have MAX_PART_HTML characters, about 3 per token.
  assert.ok(limits.part >= 4_000, JSON.stringify(limits));
});

test("falls back to Llama when the first model fails, and refuses without limits or from elsewhere", async () => {
  const models = [];
  const env = {
    SUPPORT: fakeDesk().namespace,
    STUDIO_AI_ENABLED: "true",
    AI: { run: async (model) => { models.push(model); if (models.length === 1) throw new Error("5007 paid access"); return sse('data: {"response":"<main><p>Willkommen in unserer Bäckerei</p></main>"}\n'); } },
  };
  const ok = await handleStudio(post("/api/website-studio", { mode: "edit", html: "<h1>x</h1>", instruction: "grün" }), env, origins);
  assert.equal(await ok.text(), "<main><p>Willkommen in unserer Bäckerei</p></main>");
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
