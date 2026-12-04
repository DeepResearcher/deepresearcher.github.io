// The SupportDesk Durable Object as the studio uses it: the project functions of studio-store.js on an
// in-memory node:sqlite database (the same SQL as in the Durable Object), the rest as small fakes.
import { DatabaseSync } from "node:sqlite";
import * as store from "../src/studio-store.js";

export function sqlHandle() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query, ...params) {
      const statements = query.split(";").map((s) => s.trim()).filter(Boolean);
      if (statements.length > 1) {
        db.exec(query);
        return { toArray: () => [] };
      }
      const statement = db.prepare(query);
      if (/^\s*(SELECT|WITH)\b/i.test(query)) {
        const rows = statement.all(...params).map((r) => ({ ...r }));
        return { toArray: () => rows };
      }
      statement.run(...params);
      return { toArray: () => [] };
    },
  };
}

/** `today(name)` decides the daily counters (default: always allowed). */
export function fakeDesk({ perIp = true, today = true } = {}) {
  const sql = sqlHandle();
  sql.exec(store.STUDIO_TABLES);
  const designs = new Map();
  const calls = [];
  const allowedToday = typeof today === "function" ? today : () => today;
  const stub = {
    allow: async (name, limit) => { calls.push(["hour", name, limit]); return perIp; },
    allowToday: async (name, limit) => { calls.push(["day", name, limit]); return allowedToday(name); },
    saveDesign: async (id, key, html) => { designs.set(id, { key, html }); return true; },
    design: async (id, key) => (designs.get(id)?.key === key ? designs.get(id).html : null),
  };
  for (const [name, fn] of Object.entries(store)) {
    if (typeof fn === "function" && name !== "projectView") stub[name] = async (...args) => fn(sql, ...args);
  }
  return { calls, designs, sql, stub, namespace: { jurisdiction: () => ({ idFromName: () => "desk", get: () => stub }) } };
}
