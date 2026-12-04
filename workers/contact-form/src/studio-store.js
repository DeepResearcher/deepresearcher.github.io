// Website-Studio projects in the SupportDesk Durable Object (SQLite): one project per visitor, kept by
// a cookie. It counts the AI prompts (3 free, more after payment), keeps the work (versions, chat),
// the order after a Stripe payment and the details the customer sends us afterwards.
// Plain functions on a `sql` handle (ctx.storage.sql), so the Node tests run the same code on node:sqlite.
import { DAY, safeEqual } from "./support-core.js";

/** Free projects are deleted this long after their last change; paid ones stay. */
export const FREE_KEEP_DAYS = 90;
export const ORDER_STATUSES = ["paid", "submitted", "in_progress", "published", "refunded"];

export const STUDIO_TABLES = `
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY, key TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    prompts INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'free',
    plan TEXT NOT NULL DEFAULT '', social TEXT NOT NULL DEFAULT '', social_status TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '', amount INTEGER NOT NULL DEFAULT 0, paid_at INTEGER,
    checkout TEXT NOT NULL DEFAULT '{}', payment_intent TEXT NOT NULL DEFAULT '', subscription TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL DEFAULT '{}', handoff TEXT NOT NULL DEFAULT '{}'
  );
  CREATE INDEX IF NOT EXISTS projects_status ON projects (status, updated_at);
  CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

const parse = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
};

function row(sql, id) {
  return sql.exec("SELECT * FROM projects WHERE id = ?", id).toArray()[0] || null;
}

/** What the visitor's browser and the admin page see of a project (never the key). */
export function projectView(r) {
  if (!r) return null;
  return {
    id: r.id, status: r.status, prompts: r.prompts, plan: r.plan, social: r.social, socialStatus: r.social_status,
    email: r.email, amount: r.amount, paidAt: r.paid_at, createdAt: r.created_at, updatedAt: r.updated_at,
    checkout: parse(r.checkout), handoff: parse(r.handoff),
  };
}

const isPaid = (status) => status !== "free" && status !== "refunded";

export function createStudioProject(sql, { id, key, now = Date.now() }) {
  sql.exec("INSERT INTO projects (id, key, created_at, updated_at) VALUES (?, ?, ?, ?)", id, key, now, now);
  return projectView(row(sql, id));
}

/** The project for its visitor, or null when the id or key is wrong. */
export function studioProject(sql, id, key) {
  const r = row(sql, id);
  return r && safeEqual(r.key, key) ? { ...projectView(r), state: parse(r.state) } : null;
}

/**
 * Counts one AI prompt if the project still has one: `free` prompts before payment, `free + paid` after.
 * Returns {project, left} or {error: "not_found" | "locked" | "paid_limit"}.
 */
export function useStudioPrompt(sql, id, key, { free, paid, now = Date.now() }) {
  const r = row(sql, id);
  if (!r || !safeEqual(r.key, key)) return { error: "not_found" };
  const limit = isPaid(r.status) ? free + paid : free;
  if (r.prompts >= limit) return { error: isPaid(r.status) ? "paid_limit" : "locked", project: projectView(r) };
  sql.exec("UPDATE projects SET prompts = prompts + 1, updated_at = ? WHERE id = ?", now, id);
  const project = projectView(row(sql, id));
  return { project, left: limit - project.prompts };
}

/** Gives a prompt back when the AI did not answer. */
export function refundStudioPrompt(sql, id) {
  sql.exec("UPDATE projects SET prompts = MAX(prompts - 1, 0) WHERE id = ?", id);
  return true;
}

export function saveStudioState(sql, id, key, state, now = Date.now()) {
  const r = row(sql, id);
  if (!r || !safeEqual(r.key, key)) return false;
  sql.exec("UPDATE projects SET state = ?, updated_at = ? WHERE id = ?", state, now, id);
  return true;
}

/** Remembers the Checkout session and the customer's consent before the redirect to Stripe. */
export function startStudioCheckout(sql, id, key, checkout, now = Date.now()) {
  const r = row(sql, id);
  if (!r || !safeEqual(r.key, key)) return false;
  sql.exec("UPDATE projects SET checkout = ?, updated_at = ? WHERE id = ?", JSON.stringify(checkout), now, id);
  return true;
}

/** A paid Checkout session. Idempotent: `first` is true only the first time (for the owner's e-mail). */
export function markStudioPaid(sql, id, { plan, social, email, amount, checkoutId, paymentIntent = "", subscription = "", now = Date.now() }) {
  const r = row(sql, id);
  if (!r) return { error: "not_found" };
  if (isPaid(r.status)) return { first: false, project: projectView(r) };
  sql.exec(
    `UPDATE projects SET status = 'paid', plan = ?, social = ?, social_status = ?, email = ?, amount = ?, paid_at = ?,
       payment_intent = ?, subscription = ?, checkout = json_set(checkout, '$.id', ?), updated_at = ? WHERE id = ?`,
    plan, social, social ? "active" : "", email, amount, now, paymentIntent, subscription, checkoutId, now, id,
  );
  return { first: true, project: projectView(row(sql, id)) };
}

export function markStudioRefunded(sql, paymentIntent, now = Date.now()) {
  if (!paymentIntent) return null;
  const r = sql.exec("SELECT id FROM projects WHERE payment_intent = ?", paymentIntent).toArray()[0];
  if (!r) return null;
  sql.exec("UPDATE projects SET status = 'refunded', updated_at = ? WHERE id = ?", now, r.id);
  return r.id;
}

export function endStudioSubscription(sql, subscription, now = Date.now()) {
  if (!subscription) return null;
  const r = sql.exec("SELECT id FROM projects WHERE subscription = ?", subscription).toArray()[0];
  if (!r) return null;
  sql.exec("UPDATE projects SET social_status = 'cancelled', updated_at = ? WHERE id = ?", now, r.id);
  return r.id;
}

/** Active "Social Media Start" subscriptions ordered with this e-mail address (for the cancellation form). */
export function studioSubscriptionsByEmail(sql, email) {
  return sql
    .exec("SELECT id, subscription FROM projects WHERE lower(email) = ? AND subscription != '' AND social_status = 'active'", String(email).toLowerCase())
    .toArray()
    .map((r) => ({ id: r.id, subscription: r.subscription }));
}

/** A cancellation came in: the subscription runs until the end of the paid month, then Stripe ends it. */
export function markStudioCancelling(sql, id, now = Date.now()) {
  sql.exec("UPDATE projects SET social_status = 'ending', updated_at = ? WHERE id = ? AND social_status = 'active'", now, id);
  return true;
}

/** The customer's details after payment ("please publish" / "please take over"). Only for paid projects. */
export function saveStudioHandoff(sql, id, key, handoff, now = Date.now()) {
  const r = row(sql, id);
  if (!r || !safeEqual(r.key, key)) return { error: "not_found" };
  if (!isPaid(r.status)) return { error: "not_paid" };
  const status = r.status === "paid" ? "submitted" : r.status;
  sql.exec("UPDATE projects SET handoff = ?, status = ?, updated_at = ? WHERE id = ?", JSON.stringify({ ...handoff, at: now }), status, now, id);
  return { project: projectView(row(sql, id)) };
}

/** Paid projects for the admin page, newest first. */
export function studioOrders(sql, limit = 300) {
  return sql
    .exec("SELECT * FROM projects WHERE status != 'free' ORDER BY COALESCE(paid_at, updated_at) DESC LIMIT ?", limit)
    .toArray()
    .map(projectView);
}

/**
 * Numbers for the admin page. A project starts with the visitor's first AI step (or a checkout); free ones
 * are deleted FREE_KEEP_DAYS after their last change, so the totals cover about that long.
 */
export function studioStats(sql, { free = 3, now = Date.now() } = {}) {
  const r = sql
    .exec(
      `SELECT COUNT(*) AS projects, COALESCE(SUM(prompts), 0) AS prompts,
         COALESCE(SUM(status = 'free' AND prompts >= ?), 0) AS locked,
         COALESCE(SUM(status NOT IN ('free', 'refunded')), 0) AS paid,
         COALESCE(SUM(created_at >= ?), 0) AS day, COALESCE(SUM(created_at >= ?), 0) AS week,
         COALESCE(SUM(created_at >= ?), 0) AS month
       FROM projects`,
      free, now - DAY, now - 7 * DAY, now - 30 * DAY,
    )
    .toArray()[0];
  return {
    projects: r.projects, prompts: r.prompts, locked: r.locked, paid: r.paid,
    day: r.day, week: r.week, month: r.month, keepDays: FREE_KEEP_DAYS,
  };
}

/** The latest free projects for the admin page: when, how many AI steps, what the visitor described. */
export function studioTrials(sql, limit = 50) {
  return sql
    .exec(
      `SELECT id, created_at, updated_at, prompts, json_extract(state, '$.brief') AS brief,
         json_array_length(state, '$.versions') AS versions
       FROM projects WHERE status = 'free' ORDER BY created_at DESC LIMIT ?`,
      limit,
    )
    .toArray()
    .map((r) => ({
      id: r.id, createdAt: r.created_at, updatedAt: r.updated_at, prompts: r.prompts,
      brief: typeof r.brief === "string" ? r.brief.slice(0, 300) : "", versions: r.versions || 0,
    }));
}

/** One project for the admin page, with its work. */
export function studioOrder(sql, id) {
  const r = row(sql, id);
  return r ? { ...projectView(r), state: parse(r.state) } : null;
}

export function setStudioOrderStatus(sql, id, status, now = Date.now()) {
  if (!ORDER_STATUSES.includes(status) || !row(sql, id)) return false;
  sql.exec("UPDATE projects SET status = ?, updated_at = ? WHERE id = ?", status, now, id);
  return true;
}

export function studioSetting(sql, name) {
  return sql.exec("SELECT value FROM settings WHERE name = ?", name).toArray()[0]?.value ?? null;
}

export function setStudioSetting(sql, name, value) {
  sql.exec("INSERT OR REPLACE INTO settings (name, value) VALUES (?, ?)", name, String(value));
  return true;
}

/** Daily: free projects nobody touched for FREE_KEEP_DAYS. */
export function cleanStudioProjects(sql, now = Date.now()) {
  const cutoff = now - FREE_KEEP_DAYS * DAY;
  const old = sql.exec("SELECT COUNT(*) AS n FROM projects WHERE status = 'free' AND updated_at < ?", cutoff).toArray()[0].n;
  sql.exec("DELETE FROM projects WHERE status = 'free' AND updated_at < ?", cutoff);
  return old;
}
