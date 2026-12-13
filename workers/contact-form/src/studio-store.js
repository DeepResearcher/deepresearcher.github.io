// Website-Studio projects in the SupportDesk Durable Object (SQLite): one project per visitor, kept by
// a cookie. It counts the AI prompts (3 free, more after payment), keeps the work (versions, chat),
// the order after a Stripe payment and the details the customer sends us afterwards. A visitor may save projects
// under an e-mail address and sign in with a link (studio-account.js): `studio_owners` maps projects to addresses,
// `studio_logins` keeps the links and sessions as SHA-256 hashes only. `studio_users` keeps the accounts that have a
// password (PBKDF2, salted) or Google; an address counts as verified once a link or Google proved it.
// `studio_sites` keeps what the customer panel (/kundenbereich) shows of a published site: its address, when it went
// online, until when the hosting is paid (we enter these on the admin page), and the Stripe customer for the invoices.
// Plain functions on a `sql` handle (ctx.storage.sql), so the Node tests run the same code on node:sqlite.
import { DAY, randomHex, safeEqual } from "./support-core.js";

/** Free projects are deleted this long after their last change; paid ones stay. */
export const FREE_KEEP_DAYS = 90;
export const INVITE_PROMPTS = 10;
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
  CREATE TABLE IF NOT EXISTS studio_owners (project_id TEXT PRIMARY KEY, email TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS studio_owners_email ON studio_owners (email);
  CREATE TABLE IF NOT EXISTS studio_users (
    email TEXT PRIMARY KEY, password TEXT NOT NULL DEFAULT '', google_sub TEXT NOT NULL DEFAULT '',
    verified_at INTEGER, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS studio_approved (
    project_id TEXT PRIMARY KEY, html TEXT NOT NULL, label TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS studio_sites (
    project_id TEXT PRIMARY KEY, url TEXT NOT NULL DEFAULT '', published_at INTEGER, hosting_until INTEGER,
    customer TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS studio_logins (
    hash TEXT PRIMARY KEY, kind TEXT NOT NULL, email TEXT NOT NULL, project_id TEXT NOT NULL DEFAULT '', expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS studio_invites (
    hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, project_id TEXT UNIQUE
  );
  -- Temporary provisioning for a batch of twelve invitations and one verification invite.
  INSERT OR IGNORE INTO studio_invites (hash, expires_at)
    SELECT '48339ae8750d61c283154b09f2ef518717e86dab60cbb420e9ad2a592b5895a4', 1799752434707 WHERE unixepoch() * 1000 < 1799752434707;
  INSERT OR IGNORE INTO studio_invites (hash, expires_at)
    SELECT 'a063b962d98cecbba5bbb17346e683bd08c324eb76e0ac9722ee255dba921dc1', 1799752434707 WHERE unixepoch() * 1000 < 1799752434707;
  INSERT OR IGNORE INTO studio_invites (hash, expires_at)
    SELECT '036b00a0778cffc6be99ca14eed5f4d35ef74fbae70242875713ce2c8b750268', 1799752434707 WHERE unixepoch() * 1000 < 1799752434707;
  INSERT OR IGNORE INTO studio_invites (hash, expires_at)
    SELECT '8ccb55bcfdfacd88e1955d2c7c3b8fd6675872c17a08f17d54cd79feb5f91dd7', 1799752434707 WHERE unixepoch() * 1000 < 1799752434707;
  INSERT OR IGNORE INTO studio_invites (hash, expires_at)
    SELECT 'b53be6a9ab830833370f2df581d680c26b8eaf0a7cae90ffc77f5b298eeb2e43', 1799752434707 WHERE unixepoch() * 1000 < 1799752434707;
  INSERT OR IGNORE INTO studio_invites (hash, expires_at)
    SELECT '9b624d7c36d564f16e8f51e6b8c0ad57c534fd8f53869fe409ad7e3e9e8014db', 1799752434707 WHERE unixepoch() * 1000 < 1799752434707;
  INSERT OR IGNORE INTO studio_invites (hash, expires_at)
    SELECT '68a4612b781a1a68faba3e16b35b00f1e299a54268da09af0c433fe6850674fc', 1799752434707 WHERE unixepoch() * 1000 < 1799752434707;
  INSERT OR IGNORE INTO studio_invites (hash, expires_at)
    SELECT 'ba2f0f6c37cb39396feef29cef29c412333c28f125c476455ff2821dd882098f', 1799752434707 WHERE unixepoch() * 1000 < 1799752434707;
  INSERT OR IGNORE INTO studio_invites (hash, expires_at)
    SELECT '3ca2f298140a4fb58ebe0a62704c92c024e8a7fae4f46de7879b9d1aaa9dde51', 1799752434707 WHERE unixepoch() * 1000 < 1799752434707;
  INSERT OR IGNORE INTO studio_invites (hash, expires_at)
    SELECT 'd7a94e2db7bb920ac4f13ac7a88a9ad5fafe2637ea747cd0fefbc6b132d5bb29', 1799752434707 WHERE unixepoch() * 1000 < 1799752434707;
  INSERT OR IGNORE INTO studio_invites (hash, expires_at)
    SELECT 'c484066073d2df0a9ee5bd716e33fba5fb9b95252cb8cbfeea00dce2d9683461', 1799752434707 WHERE unixepoch() * 1000 < 1799752434707;
  INSERT OR IGNORE INTO studio_invites (hash, expires_at)
    SELECT '5461c77141fa4a2d0bff8c439dec9716e23a0bc3bf62151fdedcc0b8e43f05f5', 1799752434707 WHERE unixepoch() * 1000 < 1799752434707;
  INSERT OR IGNORE INTO studio_invites (hash, expires_at)
    SELECT '91c82047578bff847571a31c013e4b42e706f7a4ed801ae5e50712ef9f26e9a6', 1799752434707 WHERE unixepoch() * 1000 < 1799752434707;
`;

const parse = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
};

function row(sql, id) {
  return sql.exec(
    `SELECT p.*, i.project_id IS NOT NULL AS invited
     FROM projects p LEFT JOIN studio_invites i ON i.project_id = p.id WHERE p.id = ?`, id,
  ).toArray()[0] || null;
}

/** What the visitor's browser and the admin page see of a project (never the key). */
export function projectView(r) {
  if (!r) return null;
  return {
    id: r.id, status: r.status, prompts: r.prompts, plan: r.plan, social: r.social, socialStatus: r.social_status,
    email: r.email, amount: r.amount, paidAt: r.paid_at, createdAt: r.created_at, updatedAt: r.updated_at,
    checkout: parse(r.checkout), handoff: parse(r.handoff), invited: Boolean(r.invited),
  };
}

const isPaid = (status) => status !== "free" && status !== "refunded";

export function createStudioProject(sql, { id, key, now = Date.now() }) {
  sql.exec("INSERT INTO projects (id, key, created_at, updated_at) VALUES (?, ?, ?, ?)", id, key, now, now);
  return projectView(row(sql, id));
}

export function createStudioInvite(sql, { hash, expiresAt }) {
  sql.exec("INSERT INTO studio_invites (hash, expires_at) VALUES (?, ?)", hash, expiresAt);
}

/** Call inside the Durable Object's synchronous storage transaction. */
export function redeemStudioInvite(sql, { hash, token, current, now = Date.now() }) {
  const invite = sql.exec("SELECT project_id, expires_at FROM studio_invites WHERE hash = ?", hash).toArray()[0];
  if (!invite) return null;
  if (invite.project_id) {
    if (invite.project_id !== current?.id) return null;
    const project = studioProject(sql, current.id, current.key);
    return project ? { token: current, project } : null;
  }
  if (invite.expires_at <= now) return null;
  sql.exec("UPDATE studio_invites SET project_id = ? WHERE hash = ?", token.id, hash);
  const project = createStudioProject(sql, { ...token, now });
  return { token, project };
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
  const freeLimit = r.invited ? Math.max(free, INVITE_PROMPTS) : free;
  const limit = isPaid(r.status) ? freeLimit + paid : freeLimit;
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

/** The version on screen in a saved studio state: {html, label}, or null when there is none. */
export function currentVersion(state) {
  const versions = Array.isArray(state?.versions) ? state.versions : [];
  if (!versions.length) return null;
  const index = Math.min(Math.max(Number(state.current) || 0, 0), versions.length - 1);
  const v = versions[index];
  return typeof v?.html === "string" && v.html ? { html: v.html, label: String(v.label || "") } : null;
}

/**
 * The customer's details after payment ("please publish" / "please take over"). Only for paid projects. The version
 * on screen at that moment is kept apart as the approved one: the customer may go on editing in the studio, but we
 * publish (or start from) exactly what was handed over. Sending the details again approves the newer version.
 */
export function saveStudioHandoff(sql, id, key, handoff, now = Date.now()) {
  const r = row(sql, id);
  if (!r || !safeEqual(r.key, key)) return { error: "not_found" };
  if (!isPaid(r.status)) return { error: "not_paid" };
  // A published site with new details: changes to publish, so it is "submitted" again until we publish them.
  const status = r.status === "paid" || r.status === "published" ? "submitted" : r.status;
  const approved = currentVersion(parse(r.state));
  sql.exec("UPDATE projects SET handoff = ?, status = ?, updated_at = ? WHERE id = ?", JSON.stringify({ ...handoff, at: now }), status, now, id);
  if (approved) {
    sql.exec("INSERT OR REPLACE INTO studio_approved (project_id, html, label, at) VALUES (?, ?, ?, ?)", id, approved.html, approved.label, now);
  }
  return { project: projectView(row(sql, id)), approved: Boolean(approved), republish: r.status === "published" };
}

/** The version the customer handed over ({html, label, at}), or null. */
export function studioApproved(sql, id) {
  return sql.exec("SELECT html, label, at FROM studio_approved WHERE project_id = ?", id).toArray()[0] || null;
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
         COALESCE(SUM(status = 'free' AND prompts >= CASE WHEN i.project_id IS NULL THEN ? ELSE ? END), 0) AS locked,
         COALESCE(SUM(status NOT IN ('free', 'refunded')), 0) AS paid,
         COALESCE(SUM(created_at >= ?), 0) AS day, COALESCE(SUM(created_at >= ?), 0) AS week,
         COALESCE(SUM(created_at >= ?), 0) AS month,
         (SELECT COUNT(*) FROM studio_owners) AS saved
       FROM projects LEFT JOIN studio_invites i ON i.project_id = projects.id`,
      free, INVITE_PROMPTS, now - DAY, now - 7 * DAY, now - 30 * DAY,
    )
    .toArray()[0];
  const u = sql
    .exec(
      `SELECT COUNT(*) AS accounts, COALESCE(SUM(google_sub != ''), 0) AS google,
         COALESCE(SUM(password != ''), 0) AS password, COALESCE(SUM(created_at >= ?), 0) AS week
       FROM studio_users`,
      now - 7 * DAY,
    )
    .toArray()[0];
  return {
    projects: r.projects, prompts: r.prompts, locked: r.locked, paid: r.paid, saved: r.saved,
    day: r.day, week: r.week, month: r.month, keepDays: FREE_KEEP_DAYS,
    accounts: u.accounts, accountsGoogle: u.google, accountsPassword: u.password, accountsWeek: u.week,
  };
}

/** The latest accounts for the admin page: address, when, how they sign in, how many projects they keep. */
export function studioAccounts(sql, limit = 50) {
  return sql
    .exec(
      `SELECT u.email, u.created_at, u.google_sub != '' AS google, u.password != '' AS password,
         u.verified_at IS NOT NULL AS verified, (SELECT COUNT(*) FROM studio_owners o WHERE o.email = u.email) AS projects
       FROM studio_users u ORDER BY u.created_at DESC LIMIT ?`,
      limit,
    )
    .toArray()
    .map((r) => ({
      email: r.email, createdAt: r.created_at, google: !!r.google, password: !!r.password, verified: !!r.verified, projects: r.projects,
    }));
}

/** The latest free projects for the admin page: when, how many AI steps, what the visitor described. */
export function studioTrials(sql, limit = 50) {
  return sql
    .exec(
      `SELECT p.id, p.created_at, p.updated_at, p.prompts, json_extract(p.state, '$.brief') AS brief,
         json_array_length(p.state, '$.versions') AS versions, o.email AS owner, i.project_id IS NOT NULL AS invited
       FROM projects p LEFT JOIN studio_owners o ON o.project_id = p.id
       LEFT JOIN studio_invites i ON i.project_id = p.id
       WHERE p.status = 'free' ORDER BY p.created_at DESC LIMIT ?`,
      limit,
    )
    .toArray()
    .map((r) => ({
      id: r.id, createdAt: r.created_at, updatedAt: r.updated_at, prompts: r.prompts, invited: Boolean(r.invited),
      brief: typeof r.brief === "string" ? r.brief.slice(0, 300) : "", versions: r.versions || 0, owner: r.owner || "",
    }));
}

/** One project for the admin page, with its work. */
export function studioOrder(sql, id) {
  const r = row(sql, id);
  return r ? { ...projectView(r), state: parse(r.state), approved: studioApproved(sql, id), site: studioSite(sql, id) } : null;
}

export function setStudioOrderStatus(sql, id, status, now = Date.now()) {
  if (!ORDER_STATUSES.includes(status) || !row(sql, id)) return false;
  sql.exec("UPDATE projects SET status = ?, updated_at = ? WHERE id = ?", status, now, id);
  return true;
}

// ---------- the published site and the customer panel ----------

/** What we entered for a project's site ({url, publishedAt, hostingUntil, customer}), or null. */
export function studioSite(sql, id) {
  const r = sql.exec("SELECT url, published_at, hosting_until, customer FROM studio_sites WHERE project_id = ?", id).toArray()[0];
  return r ? { url: r.url, publishedAt: r.published_at ?? null, hostingUntil: r.hosting_until ?? null, customer: r.customer } : null;
}

/** The admin enters the site's address, when it went online and until when the hosting is paid (null clears a date). */
export function setStudioSite(sql, id, { url = "", publishedAt = null, hostingUntil = null }) {
  if (!row(sql, id)) return false;
  sql.exec(
    `INSERT INTO studio_sites (project_id, url, published_at, hosting_until) VALUES (?, ?, ?, ?)
     ON CONFLICT (project_id) DO UPDATE SET url = excluded.url, published_at = excluded.published_at, hosting_until = excluded.hosting_until`,
    id, url, publishedAt, hostingUntil,
  );
  return studioSite(sql, id);
}

/** The Stripe customer of a paid project (for the invoices in the customer panel). */
export function setStudioCustomer(sql, id, customer) {
  if (!customer || !row(sql, id)) return false;
  sql.exec(
    "INSERT INTO studio_sites (project_id, customer) VALUES (?, ?) ON CONFLICT (project_id) DO UPDATE SET customer = excluded.customer",
    id, customer,
  );
  return true;
}

/** A subscription cancelled (or resumed) in Stripe's customer portal: it ends at the end of the paid month. */
export function setStudioSubscriptionEnding(sql, subscription, ending, now = Date.now()) {
  if (!subscription) return null;
  const r = sql.exec("SELECT id, social_status FROM projects WHERE subscription = ?", subscription).toArray()[0];
  if (!r || r.social_status === "cancelled") return null;
  sql.exec("UPDATE projects SET social_status = ?, updated_at = ? WHERE id = ?", ending ? "ending" : "active", now, r.id);
  return r.id;
}

/** A short name for an order: the company, else the first part of the description, cut at a word. */
export function panelTitle(text) {
  const all = String(text).replace(/\s+/g, " ").trim();
  const first = all.split(/[:.!?](?:\s|$)/)[0].trim();
  if (first.length >= 3 && first.length <= 70) return first;
  return all.length <= 70 ? all : `${all.slice(0, 70).replace(/\s+\S*$/, "")} …`;
}

/**
 * The customer panel of an address: its paid projects (as studioAccountProjects finds them) with the order, the
 * handed-over version, the site, and whether the studio holds changes made after the handover.
 */
export function studioPanel(sql, email) {
  const ids = studioAccountProjects(sql, email, 50).filter((p) => isPaid(p.status) || p.status === "refunded").map((p) => p.id);
  const orders = ids.map((id) => {
    const r = row(sql, id);
    const state = parse(r.state);
    const handoff = parse(r.handoff);
    const approved = studioApproved(sql, id);
    const latest = currentVersion(state);
    const site = studioSite(sql, id);
    return {
      id, status: r.status, plan: r.plan, social: r.social, socialStatus: r.social_status, amount: r.amount, paidAt: r.paid_at,
      title: panelTitle(handoff.company || /^Unternehmen:\s*(.+)$/m.exec(String(state.brief || ""))?.[1] || state.brief || ""),
      handoffAt: handoff.at || null,
      approved: approved ? { at: approved.at, label: approved.label } : null,
      changed: Boolean(approved && latest && latest.html !== approved.html),
      site: site ? { url: site.url, publishedAt: site.publishedAt, hostingUntil: site.hostingUntil } : null,
      billing: Boolean(site?.customer || parse(r.checkout).id),
    };
  });
  const drafts = studioAccountProjects(sql, email, 50).filter((p) => p.status === "free").length;
  return { orders: orders.sort((a, b) => (b.paidAt || 0) - (a.paidAt || 0)), drafts };
}

/** The Stripe Checkout session of a paid project (to find its Stripe customer later). */
export function studioCheckoutId(sql, id) {
  const r = row(sql, id);
  return r ? String(parse(r.checkout).id || "") : "";
}

export function studioSetting(sql, name) {
  return sql.exec("SELECT value FROM settings WHERE name = ?", name).toArray()[0]?.value ?? null;
}

export function setStudioSetting(sql, name, value) {
  sql.exec("INSERT OR REPLACE INTO settings (name, value) VALUES (?, ?)", name, String(value));
  return true;
}

/** Daily: free projects nobody touched for FREE_KEEP_DAYS (with their address), expired sign-in links and sessions. */
export function cleanStudioProjects(sql, now = Date.now()) {
  const cutoff = now - FREE_KEEP_DAYS * DAY;
  const old = sql.exec("SELECT COUNT(*) AS n FROM projects WHERE status = 'free' AND updated_at < ?", cutoff).toArray()[0].n;
  sql.exec("DELETE FROM projects WHERE status = 'free' AND updated_at < ?", cutoff);
  sql.exec("DELETE FROM studio_owners WHERE project_id NOT IN (SELECT id FROM projects)");
  sql.exec("DELETE FROM studio_approved WHERE project_id NOT IN (SELECT id FROM projects)");
  sql.exec("DELETE FROM studio_sites WHERE project_id NOT IN (SELECT id FROM projects)");
  sql.exec("DELETE FROM studio_logins WHERE expires_at < ?", now);
  sql.exec(`DELETE FROM studio_invites WHERE (project_id IS NULL AND expires_at <= ?)
    OR (project_id IS NOT NULL AND project_id NOT IN (SELECT id FROM projects))`, now);
  return old;
}

// ---------- saving projects under an e-mail address, signing in with a link ----------

/** A sign-in link (kind "link", once) or session (kind "session"); `projectId` is the project the link was asked for from. */
export function saveStudioLogin(sql, { hash, kind, email, projectId = "", expiresAt }) {
  sql.exec("INSERT OR REPLACE INTO studio_logins (hash, kind, email, project_id, expires_at) VALUES (?, ?, ?, ?, ?)", hash, kind, email, projectId, expiresAt);
  return true;
}

/** Uses a sign-in link once: {email, projectId} while it is valid, else null. */
export function useStudioLink(sql, hash, now = Date.now()) {
  const r = sql.exec("SELECT email, project_id, expires_at FROM studio_logins WHERE hash = ? AND kind = 'link'", hash).toArray()[0];
  sql.exec("DELETE FROM studio_logins WHERE hash = ? AND kind = 'link'", hash);
  return r && r.expires_at > now ? { email: r.email, projectId: r.project_id } : null;
}

/** The address of a valid session, else null. */
export function studioSessionEmail(sql, hash, now = Date.now()) {
  const r = sql.exec("SELECT email, expires_at FROM studio_logins WHERE hash = ? AND kind = 'session'", hash).toArray()[0];
  return r && r.expires_at > now ? r.email : null;
}

export function endStudioSession(sql, hash) {
  sql.exec("DELETE FROM studio_logins WHERE hash = ? AND kind = 'session'", hash);
  return true;
}

/**
 * Saves a project under an address; with `key`, only if it is the project's key. A project already saved under
 * another address stays there. True when the project is (now) saved under this address.
 */
export function attachStudioProject(sql, id, email, { key = null, now = Date.now() } = {}) {
  const r = id ? row(sql, id) : null;
  if (!r || (key !== null && !safeEqual(r.key, key))) return false;
  sql.exec("INSERT OR IGNORE INTO studio_owners (project_id, email, at) VALUES (?, ?, ?)", id, email, now);
  return sql.exec("SELECT email FROM studio_owners WHERE project_id = ?", id).toArray()[0]?.email === email;
}

/**
 * The projects of an address, last changed first: the ones saved under it and, once the address is verified (link or
 * Google), the paid ones ordered with it (Stripe's e-mail). With the key, for opening one on this device; the browser never gets the keys of the list.
 */
export function studioAccountProjects(sql, email, limit = 20) {
  return sql
    .exec(
      `SELECT p.id, p.key, p.status, p.prompts, p.plan, p.updated_at, json_extract(p.state, '$.brief') AS brief,
         json_array_length(p.state, '$.versions') AS versions
       FROM projects p LEFT JOIN studio_owners o ON o.project_id = p.id
       WHERE o.email = ? OR (p.status != 'free' AND lower(p.email) = ?
         AND EXISTS (SELECT 1 FROM studio_users u WHERE u.email = ? AND u.verified_at IS NOT NULL))
       ORDER BY p.updated_at DESC LIMIT ?`,
      email, email, email, limit,
    )
    .toArray()
    .map((r) => ({
      id: r.id, key: r.key, status: r.status, prompts: r.prompts, plan: r.plan, updatedAt: r.updated_at,
      brief: typeof r.brief === "string" ? r.brief.slice(0, 160) : "", versions: r.versions || 0,
    }));
}

// ---------- accounts with a password or Google ----------

/** PBKDF2-SHA-256 (Workers allow at most 100,000 iterations). Runs in the Durable Object, which has CPU time to spare. */
export const PASSWORD_ITERATIONS = 100_000;
export const MIN_PASSWORD = 8;
const enc = (text) => new TextEncoder().encode(text);
const hexOf = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");

export async function hashPassword(password, { salt = randomHex(16), iterations = PASSWORD_ITERATIONS } = {}) {
  const key = await crypto.subtle.importKey("raw", enc(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc(salt), iterations }, key, 256);
  return `pbkdf2-sha256$${iterations}$${salt}$${hexOf(bits)}`;
}

export async function passwordMatches(password, stored) {
  const [kind, iterations, salt, hash] = String(stored || "").split("$");
  if (kind !== "pbkdf2-sha256" || !hash) return false;
  return safeEqual(await hashPassword(password, { salt, iterations: Number(iterations) }), stored);
}

const userRow = (sql, email) => sql.exec("SELECT * FROM studio_users WHERE email = ?", email).toArray()[0] || null;

/** What the browser may know of an account. */
export function studioUserView(sql, email) {
  const u = userRow(sql, email);
  return { hasPassword: Boolean(u?.password), google: Boolean(u?.google_sub), verified: Boolean(u?.verified_at) };
}

/** A new account with a password. {error: "exists"} when the address already has one (password, Google or a link). */
export async function registerStudioUser(sql, { email, password, now = Date.now() }) {
  if (userRow(sql, email)) return { error: "exists" };
  const hash = await hashPassword(password);
  sql.exec("INSERT OR IGNORE INTO studio_users (email, password, created_at) VALUES (?, ?, ?)", email, hash, now);
  return userRow(sql, email)?.password === hash ? { ok: true } : { error: "exists" };
}

/** Sign-in with a password: true only for an account whose password matches. */
export async function checkStudioPassword(sql, { email, password }) {
  const u = userRow(sql, email);
  if (!u?.password) {
    await hashPassword(password); // the same time as a real check, so the answer does not tell which addresses exist
    return false;
  }
  return passwordMatches(password, u.password);
}

/** Sets or changes the password of a signed-in account. */
export async function setStudioPassword(sql, { email, password, now = Date.now() }) {
  const hash = await hashPassword(password);
  sql.exec(
    "INSERT INTO studio_users (email, password, created_at) VALUES (?, ?, ?) ON CONFLICT(email) DO UPDATE SET password = excluded.password",
    email, hash, now,
  );
  return true;
}

/**
 * The address is proven (sign-in link or Google). An account someone made earlier with this address and a password
 * but never proved loses that password and its sessions, so nobody can keep an address that is not theirs.
 * Returns {cleared} (true when such a password was removed).
 */
export function verifyStudioUser(sql, { email, googleSub = "", now = Date.now() }) {
  const u = userRow(sql, email);
  if (!u) {
    sql.exec("INSERT INTO studio_users (email, google_sub, verified_at, created_at) VALUES (?, ?, ?, ?)", email, googleSub, now, now);
    return { cleared: false };
  }
  const cleared = !u.verified_at && Boolean(u.password);
  if (cleared) sql.exec("DELETE FROM studio_logins WHERE kind = 'session' AND email = ?", email);
  sql.exec(
    "UPDATE studio_users SET verified_at = COALESCE(verified_at, ?), google_sub = CASE WHEN ? != '' THEN ? ELSE google_sub END, password = CASE WHEN ? THEN '' ELSE password END WHERE email = ?",
    now, googleSub, googleSub, cleared ? 1 : 0, email,
  );
  return { cleared };
}

/** The address of a Google account we know, by Google's stable id (the e-mail at Google may change). */
export function studioUserByGoogle(sql, googleSub) {
  return sql.exec("SELECT email FROM studio_users WHERE google_sub = ?", googleSub).toArray()[0]?.email || null;
}
