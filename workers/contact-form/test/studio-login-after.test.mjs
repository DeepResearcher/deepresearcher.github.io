import { test } from "node:test";
import assert from "node:assert/strict";
import { handleStudioAccount, LINK_MINUTES } from "../src/studio-account.js";
import { attachStudioProject, cleanStudioProjects, createStudioProject, saveStudioLogin, useStudioLink } from "../src/studio-store.js";
import { fakeDesk } from "./fake-desk.mjs";

const origin = "https://www.narli-digital.de";
const email = "kunde@example.com";
const checkout = { next: "checkout", plan: "service", social: true, channels: ["Instagram", "Google Business"] };

function setup() {
  const { sql, namespace } = fakeDesk();
  let mail;
  const env = {
    SUPPORT: namespace, CONTACT_FROM: "website@narli-digital.de",
    MAIL: { send: async (message) => { mail = message.raw; } },
  };
  class EmailMessage { constructor(from, to, raw) { this.raw = raw; } }
  const post = (path, body, cookie = "") => handleStudioAccount(new Request(`${origin}/api/website-studio/login${path}`, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.7", Cookie: cookie },
    body: JSON.stringify(body),
  }), env, { EmailMessage }, new Set([origin]));
  const request = async (after, cookie) => {
    const sent = await post("", { email, after }, cookie);
    assert.deepEqual(await sent.json(), { ok: true, minutes: LINK_MINUTES });
    const text = Buffer.from(mail.split("\r\n\r\n")[1], "base64").toString();
    const url = text.split("\r\n").find((line) => line.startsWith(origin));
    assert.match(url, /^https:\/\/www\.narli-digital\.de\/website-studio#anmelden=[0-9a-f]{48}$/);
    return url.split("=")[1];
  };
  const confirm = (token, cookie, after) => post("/confirm", { token, after }, cookie);
  const destinations = () => sql.exec("SELECT data FROM studio_login_after").toArray().map((r) => JSON.parse(r.data));
  return { sql, request, confirm, destinations };
}

test("the e-mail link reopens the original draft with its package selection, once and without order consents", async () => {
  const { sql, request, confirm, destinations } = setup();
  const a = { id: "aaaaaa-000000000001", key: "a".repeat(48) };
  const b = { id: "bbbbbb-000000000002", key: "b".repeat(48) };
  createStudioProject(sql, a);
  createStudioProject(sql, b);
  const token = await request({
    ...checkout, channels: [...checkout.channels, "Instagram", email, 123], terms: true, start: true, email, url: "https://example.com",
  }, `nd_studio=${a.id}.${a.key}`);
  assert.deepEqual(destinations(), [checkout]);
  const response = await confirm(token, `nd_studio=${b.id}.${b.key}`);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.project.ref, a.id);
  assert.deepEqual(data.after, checkout);
  assert.deepEqual(destinations(), []);
  assert.equal((await confirm(token)).status, 410);
});

test("each link has its own destination, including customer panel and checkout without a draft", async () => {
  const { request, confirm } = setup();
  const panel = await request({ next: "panel", plan: "service", email });
  const diy = await request({ next: "checkout", plan: "diy", social: false, channels: ["Facebook"] });
  assert.deepEqual((await (await confirm(diy)).json()).after, { next: "checkout", plan: "diy", social: false, channels: [] });
  assert.deepEqual((await (await confirm(panel)).json()).after, { next: "panel" });
});

test("a draft that belongs to a different account cannot redirect checkout to an unrelated project", async () => {
  const { sql, request, confirm } = setup();
  const original = { id: "aaaaaa-000000000001", key: "a".repeat(48) };
  const other = { id: "bbbbbb-000000000002", key: "b".repeat(48) };
  createStudioProject(sql, original);
  createStudioProject(sql, other);
  const token = await request(checkout, `nd_studio=${original.id}.${original.key}`);
  attachStudioProject(sql, original.id, "other@example.com");
  attachStudioProject(sql, other.id, email);
  const data = await (await confirm(token)).json();
  assert.equal(data.project.ref, other.id);
  assert.equal(data.after, undefined);
});

test("invalid or absent destinations leave sign-in unchanged, even if supplied at confirmation", async () => {
  const { request, confirm, destinations } = setup();
  for (const invalid of [undefined, { next: "https://example.com" }, { ...checkout, plan: "constructor" },
    { ...checkout, social: "true" }, { ...checkout, channels: "Instagram" }]) {
    const token = await request(invalid);
    assert.deepEqual(destinations(), []);
    const data = await (await confirm(token, "", { next: "panel" })).json();
    assert.equal(data.account.email, email);
    assert.equal(data.after, undefined);
  }
});

test("expired and purged links leave no destination, sessions never store one", () => {
  const { sql, destinations } = setup();
  for (const hash of ["expired", "purged", "session"]) {
    saveStudioLogin(sql, { hash, email, kind: hash === "session" ? "session" : "link", after: checkout, expiresAt: 1000 });
  }
  assert.equal(destinations().length, 2);
  assert.equal(useStudioLink(sql, "expired", 1000), null);
  assert.equal(destinations().length, 1);
  cleanStudioProjects(sql, 1001);
  assert.deepEqual(destinations(), []);
});
