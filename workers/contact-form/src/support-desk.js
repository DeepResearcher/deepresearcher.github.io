// The help chat's storage: one Durable Object ("desk") with SQLite, in the EU jurisdiction.
// It keeps the conversations, the owner's sign-in links and sessions (as SHA-256 hashes only)
// and the hourly e-mail counters, and deletes old data once a day (alarm).
// Strongly consistent, so the visitor and /admin/destek always see the same conversation.
// It also keeps the Website-Studio projects and orders (studio-store.js).
import { DurableObject } from "cloudflare:workers";
import { DAY, KEEP_DAYS, MAX_CUSTOMER_MESSAGES, newMessageId, newThreadId, newToken, safeEqual, snippet, supportRef, threadState } from "./support-core.js";
import * as studio from "./studio-store.js";

const HOUR = 3_600_000;

export class SupportDesk extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS threads (
        id TEXT PRIMARY KEY, key TEXT NOT NULL, email TEXT NOT NULL, lang TEXT NOT NULL, page TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, sender TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS messages_thread ON messages (thread_id, at);
      CREATE TABLE IF NOT EXISTS logins (hash TEXT PRIMARY KEY, kind TEXT NOT NULL, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS counters (name TEXT PRIMARY KEY, hour INTEGER NOT NULL, count INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS daily_counters (name TEXT PRIMARY KEY, day INTEGER NOT NULL, count INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS designs (id TEXT PRIMARY KEY, key TEXT NOT NULL, html TEXT NOT NULL, created_at INTEGER NOT NULL);
    `);
    this.sql.exec(studio.STUDIO_TABLES);
  }

  // ---------- conversations ----------

  #thread(id) {
    const row = this.sql.exec("SELECT * FROM threads WHERE id = ?", id).toArray()[0];
    if (!row) return null;
    const messages = this.sql
      .exec("SELECT id, sender, text, at FROM messages WHERE thread_id = ? ORDER BY at, id", id)
      .toArray()
      .map((m) => ({ id: m.id, from: m.sender, text: m.text, at: m.at }));
    return {
      id: row.id, key: row.key, email: row.email, lang: row.lang, page: row.page, status: row.status,
      createdAt: row.created_at, updatedAt: row.updated_at, messages,
    };
  }

  #insertMessage(threadId, from, text, at) {
    const message = { id: newMessageId(), from, text, at };
    this.sql.exec("INSERT INTO messages (id, thread_id, sender, text, at) VALUES (?, ?, ?, ?, ?)", message.id, threadId, from, text, at);
    this.sql.exec("UPDATE threads SET updated_at = ? WHERE id = ?", at, threadId);
    return message;
  }

  async #ensureAlarm() {
    if ((await this.ctx.storage.getAlarm()) == null) await this.ctx.storage.setAlarm(Date.now() + DAY);
  }

  /** A visitor's first message: the new conversation and the visitor's key. */
  async createThread({ email, text, lang, page, now = Date.now() }) {
    const id = newThreadId(now);
    const key = newToken();
    this.sql.exec(
      "INSERT INTO threads (id, key, email, lang, page, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'open', ?, ?)",
      id, key, email, lang, page, now, now,
    );
    const message = this.#insertMessage(id, "customer", text, now);
    await this.#ensureAlarm();
    return { thread: this.#thread(id), key, message };
  }

  /** The conversation for its visitor, or null when the id or key is wrong. */
  visitorThread(id, key) {
    const thread = this.#thread(id);
    return thread && safeEqual(thread.key, key) ? thread : null;
  }

  /** A visitor's further message. */
  addCustomerMessage(id, key, text, now = Date.now()) {
    const thread = this.visitorThread(id, key);
    if (!thread) return { error: "not_found" };
    if (thread.status === "closed") return { error: "closed", thread };
    if (thread.messages.filter((m) => m.from === "customer").length >= MAX_CUSTOMER_MESSAGES) return { error: "too_many", thread };
    const message = this.#insertMessage(id, "customer", text, now);
    return { thread: this.#thread(id), message };
  }

  /** Our answer from /admin/destek; reopens a closed conversation. */
  addTeamMessage(id, text, now = Date.now()) {
    if (!this.#thread(id)) return { error: "not_found" };
    this.sql.exec("UPDATE threads SET status = 'open' WHERE id = ?", id);
    const message = this.#insertMessage(id, "team", text, now);
    return { thread: this.#thread(id), message };
  }

  adminThread(id) {
    return this.#thread(id);
  }

  /** The list on /admin/destek, newest activity first. */
  listThreads(limit = 200) {
    const rows = this.sql.exec("SELECT id FROM threads ORDER BY updated_at DESC LIMIT ?", limit).toArray();
    return rows.map(({ id }) => {
      const thread = this.#thread(id);
      const last = thread.messages[thread.messages.length - 1];
      return {
        id, ref: supportRef(id), email: thread.email, lang: thread.lang, page: thread.page,
        state: threadState(thread), createdAt: thread.createdAt, updatedAt: thread.updatedAt,
        count: thread.messages.length, last: last ? { from: last.from, text: snippet(last.text, 90) } : null,
      };
    });
  }

  setStatus(id, status) {
    if (status !== "open" && status !== "closed") return false;
    this.sql.exec("UPDATE threads SET status = ? WHERE id = ?", status, id);
    return true;
  }

  deleteThread(id) {
    this.sql.exec("DELETE FROM messages WHERE thread_id = ?", id);
    this.sql.exec("DELETE FROM threads WHERE id = ?", id);
    return true;
  }

  /** At most `limit` e-mails of one kind per hour. */
  allow(name, limit, now = Date.now()) {
    const hour = Math.floor(now / HOUR);
    const row = this.sql.exec("SELECT hour, count FROM counters WHERE name = ?", name).toArray()[0];
    const count = row && row.hour === hour ? row.count : 0;
    if (count >= limit) return false;
    this.sql.exec(
      "INSERT INTO counters (name, hour, count) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET hour = excluded.hour, count = excluded.count",
      name, hour, count + 1,
    );
    return true;
  }

  /** At most `limit` uses of one kind per day (UTC), e.g. Workers AI calls for website drafts. */
  allowToday(name, limit, now = Date.now()) {
    const day = Math.floor(now / DAY);
    const row = this.sql.exec("SELECT day, count FROM daily_counters WHERE name = ?", name).toArray()[0];
    const count = row && row.day === day ? row.count : 0;
    if (count >= limit) return false;
    this.sql.exec(
      "INSERT INTO daily_counters (name, day, count) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET day = excluded.day, count = excluded.count",
      name, day, count + 1,
    );
    return true;
  }

  // ---------- Website-Studio designs sent with an offer request (90 days) ----------

  async saveDesign(id, key, html, now = Date.now()) {
    this.sql.exec("INSERT INTO designs (id, key, html, created_at) VALUES (?, ?, ?, ?)", id, key, html, now);
    await this.#ensureAlarm();
    return true;
  }

  design(id, key) {
    const row = this.sql.exec("SELECT key, html FROM designs WHERE id = ?", id).toArray()[0];
    return row && safeEqual(row.key, key) ? row.html : null;
  }

  // ---------- Website-Studio projects and orders (studio-store.js) ----------

  async createStudioProject(args) {
    const project = studio.createStudioProject(this.sql, args);
    await this.#ensureAlarm();
    return project;
  }
  async createStudioInvite(args) {
    studio.createStudioInvite(this.sql, args);
    await this.#ensureAlarm();
  }
  redeemStudioInvite(args) {
    return this.ctx.storage.transactionSync(() => studio.redeemStudioInvite(this.sql, args));
  }
  studioProject(id, key) { return studio.studioProject(this.sql, id, key); }
  useStudioPrompt(id, key, limits) { return studio.useStudioPrompt(this.sql, id, key, limits); }
  refundStudioPrompt(id) { return studio.refundStudioPrompt(this.sql, id); }
  saveStudioState(id, key, state) { return studio.saveStudioState(this.sql, id, key, state); }
  startStudioCheckout(id, key, checkout) { return studio.startStudioCheckout(this.sql, id, key, checkout); }
  markStudioPaid(id, payment) { return studio.markStudioPaid(this.sql, id, payment); }
  markStudioRefunded(paymentIntent) { return studio.markStudioRefunded(this.sql, paymentIntent); }
  endStudioSubscription(subscription) { return studio.endStudioSubscription(this.sql, subscription); }
  studioSubscriptionsByEmail(email) { return studio.studioSubscriptionsByEmail(this.sql, email); }
  markStudioCancelling(id) { return studio.markStudioCancelling(this.sql, id); }
  saveStudioHandoff(id, key, handoff) { return studio.saveStudioHandoff(this.sql, id, key, handoff); }
  studioOrders(limit) { return studio.studioOrders(this.sql, limit); }
  studioStats(options) { return studio.studioStats(this.sql, options); }
  studioTrials(limit) { return studio.studioTrials(this.sql, limit); }
  studioAccounts(limit) { return studio.studioAccounts(this.sql, limit); }
  studioOrder(id) { return studio.studioOrder(this.sql, id); }
  setStudioOrderStatus(id, status) { return studio.setStudioOrderStatus(this.sql, id, status); }
  saveStudioLogin(login) { return studio.saveStudioLogin(this.sql, login); }
  useStudioLink(hash) { return studio.useStudioLink(this.sql, hash); }
  studioSessionEmail(hash) { return studio.studioSessionEmail(this.sql, hash); }
  endStudioSession(hash) { return studio.endStudioSession(this.sql, hash); }
  attachStudioProject(id, email, options) { return studio.attachStudioProject(this.sql, id, email, options); }
  studioAccountProjects(email, limit) { return studio.studioAccountProjects(this.sql, email, limit); }
  studioUserView(email) { return studio.studioUserView(this.sql, email); }
  registerStudioUser(args) { return studio.registerStudioUser(this.sql, args); }
  checkStudioPassword(args) { return studio.checkStudioPassword(this.sql, args); }
  setStudioPassword(args) { return studio.setStudioPassword(this.sql, args); }
  verifyStudioUser(args) { return studio.verifyStudioUser(this.sql, args); }
  studioUserByGoogle(googleSub) { return studio.studioUserByGoogle(this.sql, googleSub); }
  studioSite(id) { return studio.studioSite(this.sql, id); }
  setStudioSite(id, site) { return studio.setStudioSite(this.sql, id, site); }
  setStudioCustomer(id, customer) { return studio.setStudioCustomer(this.sql, id, customer); }
  setStudioSubscriptionEnding(subscription, ending) { return studio.setStudioSubscriptionEnding(this.sql, subscription, ending); }
  studioPanel(email) { return studio.studioPanel(this.sql, email); }
  studioCheckoutId(id) { return studio.studioCheckoutId(this.sql, id); }
  studioSetting(name) { return studio.studioSetting(this.sql, name); }
  setStudioSetting(name, value) { return studio.setStudioSetting(this.sql, name, value); }

  // ---------- the owner's sign-in (hashes only) ----------

  saveLogin(hash, kind, expiresAt) {
    this.sql.exec("INSERT OR REPLACE INTO logins (hash, kind, expires_at) VALUES (?, ?, ?)", hash, kind, expiresAt);
  }

  /** A sign-in link works once, before it expires. */
  useLink(hash, now = Date.now()) {
    const row = this.sql.exec("SELECT expires_at FROM logins WHERE hash = ? AND kind = 'link'", hash).toArray()[0];
    this.sql.exec("DELETE FROM logins WHERE hash = ? AND kind = 'link'", hash);
    return Boolean(row && row.expires_at > now);
  }

  hasSession(hash, now = Date.now()) {
    const row = this.sql.exec("SELECT expires_at FROM logins WHERE hash = ? AND kind = 'session'", hash).toArray()[0];
    return Boolean(row && row.expires_at > now);
  }

  endSession(hash) {
    this.sql.exec("DELETE FROM logins WHERE hash = ? AND kind = 'session'", hash);
  }

  // ---------- deletion ----------

  /** Daily: conversations KEEP_DAYS after their last message, expired links and sessions. */
  cleanUp(now = Date.now()) {
    const cutoff = now - KEEP_DAYS * DAY;
    const old = this.sql.exec("SELECT id FROM threads WHERE updated_at < ?", cutoff).toArray();
    for (const { id } of old) this.deleteThread(id);
    this.sql.exec("DELETE FROM logins WHERE expires_at < ?", now);
    this.sql.exec("DELETE FROM counters WHERE hour < ?", Math.floor(now / HOUR) - 1);
    this.sql.exec("DELETE FROM daily_counters WHERE day < ?", Math.floor(now / DAY) - 1);
    this.sql.exec("DELETE FROM designs WHERE created_at < ?", now - 90 * DAY);
    studio.cleanStudioProjects(this.sql, now);
    return old.length;
  }

  async alarm() {
    this.cleanUp();
    await this.ctx.storage.setAlarm(Date.now() + DAY);
  }
}
