import { test } from "node:test";
import assert from "node:assert/strict";
import { adminToWww } from "../src/bare-domain.js";

test("admin pages without www go on to www, path and query kept", () => {
  const res = adminToWww(new Request("https://narli-digital.de/admin/destek/studio?p=abc"));
  assert.equal(res.status, 301);
  assert.equal(res.headers.get("Location"), "https://www.narli-digital.de/admin/destek/studio?p=abc");
  assert.equal(adminToWww(new Request("https://narli-digital.de/admin/destek")).headers.get("Location"), "https://www.narli-digital.de/admin/destek");
});

test("everything else is left alone", () => {
  assert.equal(adminToWww(new Request("https://www.narli-digital.de/admin/destek/studio")), null);
  assert.equal(adminToWww(new Request("https://narli-digital.de/api/website-studio/account")), null);
  assert.equal(adminToWww(new Request("https://narli-digital.de/studio-frame")), null);
});
