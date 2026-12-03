import assert from "node:assert/strict";
import test from "node:test";
import { handleWebsiteDraft } from "../src/website-draft.js";
import { findRequestedPage, parseWebsiteBrief } from "../../../website-draft-data.mjs";

const origin = "https://www.narli-digital.de";

test("keeps labelled multiline business details separate and captures offer descriptions", () => {
  const brief = ["Firmenname: Werkraum Ried", "Standort: Frankfurt am Main", "Leistungen:", "- Innenausbau — Ausbau nach Maß", "- Einbaumöbel", "- Montage", "Design: warm, ohne Bild", "Überschrift: Handwerk nach Plan"].join("\n");
  const parsed = parseWebsiteBrief(brief);
  assert.equal(parsed.name, "Werkraum Ried");
  assert.equal(parsed.location, "Frankfurt am Main");
  assert.deepEqual(parsed.offers, [
    { title: "Innenausbau", description: "Ausbau nach Maß" },
    { title: "Einbaumöbel", description: "" },
    { title: "Montage", description: "" },
  ]);
  assert.equal(parsed.headline, "Handwerk nach Plan");
  assert.equal(parsed.style, "warm, ohne Bild");
  assert.equal(parsed.hideImage, true);
});

test("reads offers in prose and skips declined pages", () => {
  const brief = "Webseite für ein Café Hafenblick in Lübeck mit Frühstück, Kuchen und Kaffee. Speisekarte ja, aber keine Tischreservierung.";
  const parsed = parseWebsiteBrief(brief);
  assert.equal(parsed.name, "Café Hafenblick");
  assert.equal(parsed.location, "Lübeck");
  assert.deepEqual(parsed.offers.map((offer) => offer.title), ["Frühstück", "Kuchen", "Kaffee"]);
  assert.ok(findRequestedPage(brief, /speisekarte/iu));
  assert.equal(findRequestedPage(brief, /reservier/iu), null);
  assert.ok(findRequestedPage("Keine Terminbuchung. Später bitte Terminbuchung hinzufügen.", /terminbuchung/iu));
  assert.equal(findRequestedPage("Terminbuchung. Doch keine Terminbuchung.", /terminbuchung/iu), null);
});
const draft = {
  name: "Schreinerei Holz & Maß",
  location: "Berlin",
  headline: "Einbaumöbel für Ihr Zuhause",
  intro: "Entdecken Sie unsere Küchen und Einbaumöbel.",
  services: ["Einbaumöbel", "Küchen"],
  style: "clear",
};

function send({ body = JSON.stringify({ brief: "Die Schreinerei Holz & Maß in Berlin bietet Einbaumöbel und Küchen." }), from = origin, limit = true, enabled = "true", output = draft, revise = false } = {}) {
  let calls = 0;
  const env = {
    DRAFT_AI_ENABLED: enabled,
    AI: {
      run(model, options) {
        calls++;
        assert.equal(model, "@cf/meta/llama-3.3-70b-instruct-fp8-fast");
        assert.equal(options.response_format.type, "json_schema");
        assert.ok(Object.hasOwn(options.response_format.json_schema.properties, "extraPages"));
        assert.equal(options.messages[1].role, "user");
        return { response: output };
      },
    },
    DRAFT_LIMITER: { limit: async () => ({ success: limit }) },
  };
  const request = new Request(`${origin}/api/website-draft${revise ? "?mode=revise" : ""}`, {
    method: "POST",
    headers: { Origin: from, "Content-Type": "application/json" },
    body,
  });
  const json = (value, status = 200, headers) => Response.json(value, { status, headers });
  return handleWebsiteDraft(request, env, new Set([origin]), json).then((response) => ({ response, calls }));
}

test("returns only validated draft fields from structured model output", async () => {
  const { response, calls } = await send({ output: JSON.stringify({ ...draft, url: "https://example.com" }) });
  assert.equal(response.status, 200);
  assert.equal(calls, 1);
  assert.deepEqual(await response.json(), { draft });
});

test("keeps separate page content and the matching descriptions for valid offers", async () => {
  const { response } = await send({ output: {
    ...draft,
    about: " Holz & Maß ist eine Berliner Schreinerei. ",
    contactIntro: " Erzählen Sie uns von Ihrem Projekt. ",
    services: ["Einbaumöbel", " ", "Küchen"],
    serviceDetails: ["Planung für Nischen.", "Verwerfen", "Lösungen passend zum Grundriss."],
  } });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { draft: {
    ...draft,
    about: "Holz & Maß ist eine Berliner Schreinerei.",
    contactIntro: "Erzählen Sie uns von Ihrem Projekt.",
    serviceDetails: ["Planung für Nischen.", "Lösungen passend zum Grundriss."],
  } });
});

test("keeps recognized extra pages in order and strips duplicates and unsupported fields", async () => {
  const { response } = await send({ output: {
    ...draft,
    extraPages: [
      { kind: "admin", heading: "Fremde Seite" },
      { kind: "referenzen", heading: " Ausgewählte Projekte ", items: [{ title: " Küchenumbau ", description: " Einbau nach Maß. ", url: "https://example.com" }] },
      { kind: "referenzen", heading: "Doppelte Seite" },
      { kind: "termin", intro: " Planen Sie ein Gespräch. ", items: [] },
    ],
  } });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).draft.extraPages, [
    { kind: "referenzen", heading: "Ausgewählte Projekte", intro: "", items: [{ title: "Küchenumbau", description: "Einbau nach Maß." }] },
    { kind: "termin", heading: "Termine", intro: "Planen Sie ein Gespräch.", items: [] },
  ]);
});

test("edits a current draft without losing its services and ignores unrelated fields", async () => {
  const { response, calls } = await send({
    revise: true,
    body: JSON.stringify({ draft: { ...draft, palette: "green", extraPages: [] }, instruction: "Bitte heller und Überschrift ändern." }),
    output: { palette: "light", headline: "Handwerk nach Maß", unrelated: true },
  });
  assert.equal(response.status, 200);
  assert.equal(calls, 1);
  assert.deepEqual((await response.json()).draft, { ...draft, headline: "Handwerk nach Maß", palette: "light", extraPages: [] });
});

test("rejects revisions without a valid previous draft before running inference", async () => {
  const { response, calls } = await send({ revise: true, body: JSON.stringify({ draft: {}, instruction: "Dunkler" }) });
  assert.equal(response.status, 422);
  assert.equal(calls, 0);
});

test("keeps inference disabled until DRAFT_AI_ENABLED is true", async () => {
  const { response, calls } = await send({ enabled: "false" });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "ai_disabled" });
  assert.equal(calls, 0);
});

test("rejects malformed or oversized input and rate-limited requests before running AI", async () => {
  for (const [options, status] of [
    [{ from: "https://example.com" }, 403],
    [{ body: "{" }, 400],
    [{ body: JSON.stringify({ brief: "small" }) }, 422],
    [{ body: JSON.stringify({ brief: "x".repeat(5000) }) }, 413],
    [{ limit: false }, 429],
  ]) {
    const result = await send(options);
    assert.equal(result.response.status, status);
    assert.equal(result.calls, 0);
  }
});

test("signals fallback if the model returns an unknown style or invalid JSON", async () => {
  for (const output of [{ ...draft, style: "unknown" }, "not JSON"]) {
    const { response } = await send({ output });
    assert.equal(response.status, 502);
  }
});

// The SupportDesk Durable Object as the limits see it: a namespace with one stub.
function fakeDesk({ perIp = true, today = true } = {}) {
  const seen = [];
  const stub = {
    allow: async (name, limit) => { seen.push(["hour", name, limit]); return perIp; },
    allowToday: async (name, limit) => { seen.push(["day", name, limit]); return today; },
  };
  return { seen, namespace: { jurisdiction: () => ({ idFromName: () => "desk", get: () => stub }) } };
}

async function sendWithDesk(desk, extra = {}) {
  let calls = 0;
  const env = {
    DRAFT_AI_ENABLED: "true",
    SUPPORT: desk.namespace,
    AI: { run() { calls++; return { response: draft }; } },
    ...extra,
  };
  const request = new Request(`${origin}/api/website-draft`, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.7" },
    body: JSON.stringify({ brief: "Unsere Schreinerei in Berlin bietet Einbaumöbel und Küchen." }),
  });
  const json = (value, status = 200, headers) => Response.json(value, { status, headers });
  return { response: await handleWebsiteDraft(request, env, new Set([origin]), json), calls };
}

test("counts every AI call per hashed IP address and per day in the Durable Object", async () => {
  const desk = fakeDesk();
  const { response, calls } = await sendWithDesk(desk, { DRAFT_AI_DAILY_LIMIT: "25" });
  assert.equal(response.status, 200);
  assert.equal(calls, 1);
  assert.equal(desk.seen[0][0], "hour");
  assert.match(desk.seen[0][1], /^ip:draft:[0-9a-f]{24}$/);
  assert.equal(desk.seen[0][1].includes("203.0.113.7"), false);
  assert.deepEqual(desk.seen[1], ["day", "draft-ai", 25]);
});

test("stops before the AI when the hourly or the daily limit is reached", async () => {
  for (const [desk, error] of [[fakeDesk({ perIp: false }), "rate"], [fakeDesk({ today: false }), "daily"]]) {
    const { response, calls } = await sendWithDesk(desk);
    assert.equal(response.status, 429);
    assert.deepEqual(await response.json(), { error });
    assert.equal(calls, 0);
  }
});

test("never runs the AI without any limit", async () => {
  const { response, calls } = await sendWithDesk({ namespace: undefined }, { SUPPORT: undefined });
  assert.equal(response.status, 503);
  assert.equal(calls, 0);
});

import { HOME_SECTIONS, INDUSTRIES, normalizeDraft as normalizeShared, parseWebsiteBrief as parseShared } from "../../../website-draft-data.mjs";

test("keeps industry, section order, highlights, steps and opening hours, and drops unknown values", () => {
  const result = normalizeShared({
    name: "Salon Schnittpunkt", headline: "Zeit für Sie.", intro: "Haarschnitte in Hoppegarten.", style: "calm",
    services: ["Haarschnitte"], industry: "salon", hours: "Di–Sa 9.00–18.00 Uhr",
    sections: ["highlights", "services", "unknown", "highlights", "cta"],
    highlights: [{ title: "Beratung zuerst", description: "Wir hören zu." }, { title: "" }, { title: "Zeit", description: "x".repeat(400) }],
    steps: "not a list",
  });
  assert.equal(result.industry, "salon");
  assert.deepEqual(result.sections, ["highlights", "services", "cta"]);
  assert.equal(result.highlights.length, 2);
  assert.equal(result.highlights[1].description.length, 140);
  assert.equal(result.hours, "Di–Sa 9.00–18.00 Uhr");
  assert.equal(Object.hasOwn(result, "steps"), false);
  assert.equal(normalizeShared({ ...result, industry: "casino" }).industry, undefined);
  assert.ok(Object.keys(INDUSTRIES).includes("general"));
  assert.deepEqual(Object.keys(HOME_SECTIONS), ["services", "highlights", "steps", "about", "contact", "cta"]);
});

test("reads the name before the place and opening hours with dots from a brief", () => {
  const brief = "Friseursalon Schnittpunkt in Hoppegarten. Wir bieten Haarschnitte, Färben und Hochsteckfrisuren.\nÖffnungszeiten: Di–Sa 9.00–18.00 Uhr";
  const parsed = parseShared(brief);
  assert.equal(parsed.name, "Friseursalon Schnittpunkt");
  assert.equal(parsed.location, "Hoppegarten");
  assert.equal(parsed.hours, "Di–Sa 9.00–18.00 Uhr");
  assert.equal(parseShared("Wir sind eine kleine Bäckerei in Potsdam und backen Sauerteigbrot.").name, "kleine Bäckerei");
});

import { groundInBrief } from "../src/website-draft.js";

test("replaces a made-up name, place or opening hours with what the brief says", () => {
  const brief = "Physiotherapie Bewegt in Berlin-Mitte. Wir bieten Krankengymnastik und Rückentraining. Öffnungszeiten: Mo–Fr 8.00–19.00 Uhr";
  const grounded = groundInBrief({ name: "Ludwig", location: "Potsdam", hours: "24/7", headline: "H", intro: "I", style: "calm", services: ["Krankengymnastik"], sections: ["services", "cta", "about"] }, brief);
  assert.equal(grounded.name, "Physiotherapie Bewegt");
  assert.equal(grounded.location, "Berlin-Mitte");
  assert.equal(grounded.hours, "Mo–Fr 8.00–19.00 Uhr");
  assert.deepEqual(grounded.sections, ["services", "about", "contact", "cta"]);
  const noHours = groundInBrief({ name: "Physiotherapie Bewegt", hours: "Mo–Fr 9–17 Uhr", sections: ["services"] }, "Physiotherapie Bewegt in Berlin.");
  assert.equal(Object.hasOwn(noHours, "hours"), false);
  assert.deepEqual(noHours.sections, ["services", "cta"]);
});

test("cleans stray marks and cuts long texts at a whole word", () => {
  const result = normalizeShared({
    name: "X", headline: "H", intro: "I", style: "clear", services: [">Krankengymnastik", "• Massage"],
    highlights: [{ title: "Fachkundig", description: "Unser Team steht Ihnen gerne zur Verfügung, um Ihre Fragen zu beantworten und Ihnen zu helfen, die richtigen Entscheidungen für Ihre Gesundheit zu treffen." }],
  });
  assert.deepEqual(result.services, ["Krankengymnastik", "Massage"]);
  const text = result.highlights[0].description;
  assert.ok(text.length <= 140, text.length);
  assert.ok(text.endsWith("…"));
  assert.ok(!text.includes("Gesundt"));
});

test("drops highlights and about sentences with claims the brief does not back", () => {
  const brief = "Physiotherapie Bewegt in Berlin. Wir bieten Krankengymnastik und Rückentraining.";
  const grounded = groundInBrief({
    name: "Physiotherapie Bewegt", headline: "H", intro: "I", style: "calm", services: ["Krankengymnastik"], sections: ["services"],
    highlights: [
      { title: "Erfahrene Therapeuten", description: "Unsere Therapeuten sind gut ausgebildet." },
      { title: "Zeit für Sie", description: "Wir hören zu und erklären jeden Schritt." },
      { title: "Moderne Geräte", description: "Wir verwenden moderne Therapiegeräte." },
    ],
    about: "Wir sind seit 20 Jahren für Sie da. Bei uns stehen Sie im Mittelpunkt.",
  }, brief);
  assert.deepEqual(grounded.highlights.map((card) => card.title), ["Zeit für Sie"]);
  assert.equal(grounded.about, "Bei uns stehen Sie im Mittelpunkt.");
  const backed = groundInBrief({ name: "Praxis Nord", headline: "H", intro: "I", style: "calm", services: ["A"], highlights: [{ title: "Zertifiziert", description: "Zertifiziert nach DIN." }] }, "Praxis Nord in Kiel, zertifiziert nach DIN EN ISO 9001.");
  assert.equal(backed.highlights.length, 1);
});
