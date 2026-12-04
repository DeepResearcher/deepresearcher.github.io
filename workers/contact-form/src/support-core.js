// The help chat's rules, words and e-mails. support-desk.js keeps the conversations,
// support-routes.js answers the requests. No Cloudflare APIs in here, so the Node tests
// (test/support.test.mjs) run the same code.
import { base64, encodeHeader, isEmail } from "./message.js";

export const SITE_URL = "https://www.narli-digital.de";
export const MAX_TEXT = 2000;
export const MIN_TEXT = 2;
/** Visitor messages per conversation; after that the visitor is asked to e-mail us. */
export const MAX_CUSTOMER_MESSAGES = 40;
/** A person needs at least this long to write the first message (bots are faster). */
export const MIN_FILL_MS = 2000;
/** Conversations are deleted this long after their last message. */
export const KEEP_DAYS = 180;
/** E-mails to the owner about visitor messages per hour; the rest is still saved and listed. */
export const OWNER_MAILS_PER_HOUR = 30;
export const LOGIN_MAILS_PER_HOUR = 5;
export const LOGIN_LINK_MINUTES = 15;
export const SESSION_DAYS = 30;
export const DAY = 86_400_000;

export const THREAD_ID = /^[0-9a-z]{6,10}-[0-9a-f]{12}$/;
export const isThreadId = (value) => typeof value === "string" && THREAD_ID.test(value);
const TOKEN = /^[0-9a-f]{48}$/;
export const isToken = (value) => typeof value === "string" && TOKEN.test(value);

export function randomHex(bytes) {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  return [...buffer].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const newThreadId = (now = Date.now()) => `${now.toString(36)}-${randomHex(6)}`;
/** A visitor's key to their conversation, a login link's token, an admin session. */
export const newToken = () => randomHex(24);
export const newMessageId = () => randomHex(8);
/** Short reference shown to the owner and in e-mails, e.g. "3F9A1C". */
export const supportRef = (id) => (String(id).split("-")[1] || String(id)).slice(0, 6).toUpperCase();

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Compares two strings in constant time (for keys). */
export function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** A message as it is kept: line breaks normalised, control characters removed, 2–2000 characters. */
export function cleanSupportText(value) {
  if (typeof value !== "string") return null;
  const text = value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text.length >= MIN_TEXT && text.length <= MAX_TEXT ? text : null;
}

export function cleanSupportEmail(value) {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= 200 && isEmail(email) ? email : null;
}

/** The page the chat was opened on: a plain path on this site, nothing else. */
export function cleanSupportPage(value) {
  if (typeof value !== "string") return "/";
  const page = value.trim().slice(0, 200);
  return /^\/[A-Za-z0-9/_.\-]*$/.test(page) ? page : "/";
}

export const cleanLang = (value) => (value === "en" ? "en" : "de");

export const snippet = (text, length = 60) => {
  const line = String(text).replace(/\s+/g, " ").trim();
  return line.length > length ? `${line.slice(0, length - 1)}…` : line;
};

/** "new": nobody answered yet; "waiting": the visitor wrote after our answer; "answered"; "closed". */
export function threadState(thread) {
  if (thread.status === "closed") return "closed";
  const last = thread.messages[thread.messages.length - 1];
  if (!last || last.from === "team") return "answered";
  return thread.messages.some((m) => m.from === "team") ? "waiting" : "new";
}

export const customerMessages = (thread) => thread.messages.filter((m) => m.from === "customer").length;

/** What the visitor's browser gets: no key, no page, no internal fields. */
export function visitorView(thread) {
  return {
    id: thread.id,
    email: thread.email,
    status: thread.status,
    messages: thread.messages.map((m) => ({ id: m.id, from: m.from, text: m.text, at: new Date(m.at).toISOString() })),
  };
}

/** Where the visitor continues the conversation: their language's homepage, the key after "#" (never sent to a server). */
export const chatUrl = (id, key, lang, site = SITE_URL) => `${site}${lang === "en" ? "/en/" : "/"}#hilfe=${id}.${key}`;
export const adminUrl = (id, site = SITE_URL) => `${site}/admin/destek${id ? `?t=${id}` : ""}`;

// ---------- e-mails ----------

const ANSWER_COPY = {
  de: {
    subject: (ref) => `Ihre Nachricht an NARLI DIGITAL [${ref}]`,
    hello: "Hallo,",
    intro: "wir haben auf Ihre Nachricht im Chat auf narli-digital.de geantwortet:",
    button: "Zum Chat",
    continue: "Sie können im Chat weiterschreiben oder einfach auf diese E-Mail antworten.",
    regards: "Viele Grüße\nIhr Team von NARLI DIGITAL",
    yours: "Ihre Nachricht",
  },
  en: {
    subject: (ref) => `Your message to NARLI DIGITAL [${ref}]`,
    hello: "Hello,",
    intro: "we have answered your message in the chat on narli-digital.de:",
    button: "Open the chat",
    continue: "You can continue in the chat or simply reply to this e-mail.",
    regards: "Best regards\nThe NARLI DIGITAL team",
    yours: "Your message",
  },
};

const escapeHtml = (text) =>
  String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const mailDate = (date) =>
  new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Berlin" }).format(date);

const wrapBase64 = (text) => base64(text).replace(/.{1,76}/g, "$&\r\n");

export function plainMail({ from, fromName, to, replyTo, subject, body, date = new Date(), id = crypto.randomUUID() }) {
  const headers = [
    `From: ${encodeHeader(fromName)} <${from}>`,
    `To: <${to}>`,
    ...(replyTo ? [`Reply-To: <${replyTo}>`] : []),
    `Subject: ${encodeHeader(subject)}`,
    `Date: ${date.toUTCString()}`,
    `Message-ID: <${id}@narli-digital.de>`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
  ];
  return `${headers.join("\r\n")}\r\n\r\n${wrapBase64(body)}`;
}

/** The owner's e-mail about a visitor message. Reply-To is the visitor. */
export function ownerMail({ thread, message, from, to, date = new Date(), id }) {
  const ref = supportRef(thread.id);
  const first = thread.messages.length <= 1;
  const body = [
    first ? "Neue Nachricht im Hilfe-Chat auf narli-digital.de" : "Neue Nachricht in einem laufenden Hilfe-Chat",
    "",
    `Von: ${thread.email}`,
    `Sprache: ${thread.lang === "en" ? "Englisch" : "Deutsch"}`,
    `Seite: ${thread.page}`,
    `Gesendet: ${mailDate(new Date(message.at))} Uhr`,
    `Gespräch: ${ref}`,
    "",
    "Nachricht:",
    message.text,
    "",
    "--",
    `Im Chat antworten (die Antwort erscheint dann auch im Chat): ${adminUrl(thread.id)}`,
    `Eine Antwort auf diese E-Mail geht direkt an ${thread.email}, erscheint aber nicht im Chat.`,
  ].join("\r\n");
  return plainMail({
    from, fromName: "NARLI DIGITAL Hilfe-Chat", to, replyTo: thread.email,
    subject: `Hilfe-Chat [${ref}]: ${snippet(message.text, 50)}`, body, date, id,
  });
}

/** The words of our answer e-mail, also used for the Gmail fallback on /admin/destek. */
export function answerMailParts({ thread, text, key }) {
  const copy = ANSWER_COPY[thread.lang] || ANSWER_COPY.de;
  const link = chatUrl(thread.id, key, thread.lang);
  const lastCustomer = [...thread.messages].reverse().find((m) => m.from === "customer");
  const subject = copy.subject(supportRef(thread.id));
  const plain = [
    copy.hello, "", copy.intro, "", text, "", `${copy.button}: ${link}`, "", copy.continue, "", copy.regards,
    ...(lastCustomer ? ["", `> ${copy.yours}:`, ...lastCustomer.text.split("\n").map((l) => `> ${l}`)] : []),
  ].join("\n");
  const html = `<!doctype html><html><body style="margin:0;background:#f4f7fb;font-family:Arial,Helvetica,sans-serif;color:#11213a">
<div style="max-width:560px;margin:0 auto;padding:28px 20px">
<p style="font-size:13px;letter-spacing:.14em;font-weight:700;color:#087b6d;margin:0 0 18px">NARLI DIGITAL</p>
<div style="background:#ffffff;border:1px solid #dfe6ef;border-radius:16px;padding:24px">
<p style="margin:0 0 12px">${escapeHtml(copy.hello)}</p>
<p style="margin:0 0 16px">${escapeHtml(copy.intro)}</p>
<div style="background:#eef8f6;border-radius:12px;padding:14px 16px;white-space:pre-wrap;line-height:1.5">${escapeHtml(text)}</div>
<p style="margin:22px 0"><a href="${escapeHtml(link)}" style="display:inline-block;background:#4cd7c3;color:#06151b;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:12px">${escapeHtml(copy.button)}</a></p>
<p style="margin:0 0 12px;color:#55657a">${escapeHtml(copy.continue)}</p>
<p style="margin:0;white-space:pre-line">${escapeHtml(copy.regards)}</p>
</div></div></body></html>`;
  return { subject, plain, html, link };
}

/** Our answer to the visitor: text and HTML, with a button back to the chat. */
export function answerMail({ thread, text, key, from, replyTo, date = new Date(), id = crypto.randomUUID() }) {
  const { subject, plain, html } = answerMailParts({ thread, text, key });
  const boundary = `nd-${randomHex(12)}`;
  const headers = [
    `From: ${encodeHeader("NARLI DIGITAL")} <${from}>`,
    `To: <${thread.email}>`,
    `Reply-To: <${replyTo}>`,
    `Subject: ${encodeHeader(subject)}`,
    `Date: ${date.toUTCString()}`,
    `Message-ID: <${id}@narli-digital.de>`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  const part = (type, content) =>
    [`--${boundary}`, `Content-Type: ${type}; charset=UTF-8`, "Content-Transfer-Encoding: base64", "", wrapBase64(content)].join("\r\n");
  return `${headers.join("\r\n")}\r\n\r\n${part("text/plain", plain.replace(/\n/g, "\r\n"))}\r\n${part("text/html", html)}\r\n--${boundary}--\r\n`;
}

/** The same answer, ready to send from Gmail when Cloudflare refuses to send it. */
export function gmailComposeUrl({ to, subject, body }) {
  const params = new URLSearchParams({ view: "cm", fs: "1", to, su: subject, body });
  return `https://mail.google.com/mail/?${params.toString()}`;
}

/** The sign-in link for /admin/destek, sent only to the owner's inbox. */
export function loginMail({ link, from, to, date = new Date(), id }) {
  const body = [
    "Anmeldung für das Chat-Postfach auf narli-digital.de",
    "",
    `Dieser Link ist ${LOGIN_LINK_MINUTES} Minuten gültig und funktioniert nur einmal:`,
    link,
    "",
    "Wenn Sie die Anmeldung nicht angefordert haben, ignorieren Sie diese E-Mail.",
  ].join("\r\n");
  return plainMail({ from, fromName: "NARLI DIGITAL Hilfe-Chat", to, subject: "Anmeldung Chat-Postfach", body, date, id });
}

/** a***@gmail.com: shown on the sign-in page so the owner knows where the link goes. */
export function maskEmail(email) {
  const [user, domain] = String(email || "").split("@");
  if (!user || !domain) return "";
  return `${user.slice(0, 1)}***@${domain}`;
}
