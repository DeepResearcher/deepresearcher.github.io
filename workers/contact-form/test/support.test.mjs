import { test } from "node:test";
import assert from "node:assert/strict";
import {
  answerMail, answerMailParts, chatUrl, cleanSupportEmail, cleanSupportPage, cleanSupportText, gmailComposeUrl,
  isThreadId, isToken, loginMail, maskEmail, newThreadId, newToken, ownerMail, safeEqual, sha256Hex, snippet,
  supportRef, threadState, visitorView,
} from "../src/support-core.js";

const decodeBody = (raw) => {
  const [, body] = raw.split("\r\n\r\n");
  return Buffer.from(body.replace(/\r\n/g, ""), "base64").toString("utf8");
};

const thread = (messages, extra = {}) => ({
  id: "mfx1abcd-0123456789ab", key: "a".repeat(48), email: "kunde@example.com", lang: "de", page: "/website-erstellen-lassen",
  status: "open", createdAt: 1, updatedAt: 2, messages, ...extra,
});

test("ids and keys have the expected shape", () => {
  const id = newThreadId(Date.UTC(2026, 10, 30));
  assert.ok(isThreadId(id), id);
  assert.ok(isToken(newToken()));
  assert.notEqual(newToken(), newToken());
  assert.equal(supportRef("mfx1abcd-0123456789ab"), "012345");
  assert.equal(isThreadId("../etc"), false);
  assert.equal(isToken("abc"), false);
});

test("keys are compared exactly", () => {
  assert.ok(safeEqual("abc", "abc"));
  assert.equal(safeEqual("abc", "abd"), false);
  assert.equal(safeEqual("abc", "ab"), false);
  assert.equal(safeEqual(null, "ab"), false);
});

test("sha256Hex hashes like the standard", async () => {
  assert.equal(await sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("messages are cleaned and limited", () => {
  assert.equal(cleanSupportText("  Hallo\r\nWelt \u0007 "), "Hallo\nWelt");
  assert.equal(cleanSupportText("a\n\n\n\nb"), "a\n\nb");
  assert.equal(cleanSupportText("x"), null);
  assert.equal(cleanSupportText("x".repeat(2001)), null);
  assert.equal(cleanSupportText(42), null);
});

test("e-mail addresses and pages are cleaned", () => {
  assert.equal(cleanSupportEmail(" Kunde@Example.COM "), "kunde@example.com");
  assert.equal(cleanSupportEmail("kein mail"), null);
  assert.equal(cleanSupportEmail("a@b.c\r\nBcc: x@y.z"), null);
  assert.equal(cleanSupportPage("/en/website-service"), "/en/website-service");
  assert.equal(cleanSupportPage("https://evil.example/"), "/");
  assert.equal(cleanSupportPage("/x?<script>"), "/");
});

test("conversation states", () => {
  assert.equal(threadState(thread([{ from: "customer", text: "Hi", at: 1 }])), "new");
  assert.equal(threadState(thread([{ from: "customer", text: "Hi", at: 1 }, { from: "team", text: "Hallo", at: 2 }])), "answered");
  assert.equal(threadState(thread([{ from: "customer", text: "Hi", at: 1 }, { from: "team", text: "Hallo", at: 2 }, { from: "customer", text: "Und?", at: 3 }])), "waiting");
  assert.equal(threadState(thread([{ from: "customer", text: "Hi", at: 1 }], { status: "closed" })), "closed");
});

test("the visitor's view has no key, page or internal fields", () => {
  const view = visitorView(thread([{ id: "m1", from: "customer", text: "Hi", at: Date.UTC(2026, 10, 30, 10) }]));
  assert.deepEqual(Object.keys(view).sort(), ["email", "id", "messages", "status"]);
  assert.equal(view.messages[0].at, "2026-11-30T10:00:00.000Z");
  assert.equal(JSON.stringify(view).includes("a".repeat(48)), false);
});

test("chat link: language homepage with the key after #", () => {
  assert.equal(chatUrl("id-1", "k", "de"), "https://www.narli-digital.de/#hilfe=id-1.k");
  assert.equal(chatUrl("id-1", "k", "en"), "https://www.narli-digital.de/en/#hilfe=id-1.k");
});

test("owner e-mail: reply goes to the visitor, link to the inbox", () => {
  const t = thread([{ id: "m1", from: "customer", text: "Ich brauche eine Website für meinen Friseursalon.", at: Date.UTC(2026, 10, 30, 10) }]);
  const raw = ownerMail({ thread: t, message: t.messages[0], from: "website@narli-digital.de", to: "owner@example.com", id: "x" });
  assert.match(raw, /^From: =\?UTF-8\?B\?.+\?= <website@narli-digital.de>/m);
  assert.match(raw, /^Reply-To: <kunde@example.com>$/m);
  const body = decodeBody(raw);
  assert.match(body, /Neue Nachricht im Hilfe-Chat/);
  assert.match(body, /Friseursalon/);
  assert.match(body, /https:\/\/www\.narli-digital\.de\/admin\/destek\?t=mfx1abcd-0123456789ab/);
});

test("answer e-mail: multipart in the visitor's language with the chat link", () => {
  const t = thread([{ id: "m1", from: "customer", text: "Hello <b>", at: 1 }], { lang: "en" });
  const raw = answerMail({ thread: t, text: "Thanks, we'll call you.", key: "k".repeat(48), from: "website@narli-digital.de", replyTo: "info@narli-digital.de", id: "y" });
  assert.match(raw, /^To: <kunde@example.com>$/m);
  assert.match(raw, /^Reply-To: <info@narli-digital.de>$/m);
  assert.match(raw, /multipart\/alternative; boundary="nd-[0-9a-f]{24}"/);
  const parts = answerMailParts({ thread: t, text: "Thanks <you>", key: "k".repeat(48) });
  assert.match(parts.subject, /^Your message to NARLI DIGITAL \[012345\]$/);
  assert.match(parts.plain, /Open the chat: https:\/\/www\.narli-digital\.de\/en\/#hilfe=/);
  assert.match(parts.html, /Thanks &lt;you&gt;/);
  assert.equal(parts.html.includes("<you>"), false);
});

test("Gmail fallback carries recipient, subject and body", () => {
  const url = new URL(gmailComposeUrl({ to: "a@b.de", subject: "Betreff", body: "Zeile 1\nZeile 2" }));
  assert.equal(url.hostname, "mail.google.com");
  assert.equal(url.searchParams.get("to"), "a@b.de");
  assert.equal(url.searchParams.get("body"), "Zeile 1\nZeile 2");
});

test("login e-mail and masked address", () => {
  const raw = loginMail({ link: "https://www.narli-digital.de/admin/destek/login?t=abc", from: "website@narli-digital.de", to: "owner@example.com", id: "z" });
  assert.match(decodeBody(raw), /admin\/destek\/login\?t=abc/);
  assert.equal(maskEmail("serhan@example.com"), "s***@example.com");
  assert.equal(maskEmail(undefined), "");
  assert.equal(snippet("a  b\nc", 10), "a b c");
  assert.equal(snippet("x".repeat(20), 10).length, 10);
});
