// Check that the Cloudflare Web Analytics beacon is allowed on every public HTML page.
// We rely on Cloudflare's automatic beacon injection; do not install a duplicate snippet.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT_ORIGIN = "https://static.cloudflareinsights.com";
const REPORT_ORIGIN = "https://cloudflareinsights.com";
const excludedDirectories = new Set([".git", ".github", ".next", "node_modules", "assets", "workers", "tools"]);
const errors = [];
let checked = 0;

function permits(policy, directive, origin) {
  const part = policy.split(";").map((value) => value.trim()).find((value) => value.startsWith(directive + " "));
  return Boolean(part && part.split(/\s+/).includes(origin));
}

function checkPolicy(policy, path) {
  for (const [directive, origin] of [["script-src", SCRIPT_ORIGIN], ["connect-src", REPORT_ORIGIN]]) {
    if (!permits(policy, directive, origin)) errors.push(`${path}: ${directive} missing ${origin}`);
  }
}

const headers = readFileSync(join(root, "_headers"), "utf8");
const policyHeader = headers.split(/\r?\n/).find((line) => /^\s*Content-Security-Policy:\s*/i.test(line));
if (!policyHeader) errors.push("_headers: missing Content-Security-Policy");
else checkPolicy(policyHeader.replace(/^\s*Content-Security-Policy:\s*/i, ""), "_headers");

function visit(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!excludedDirectories.has(entry.name)) visit(path);
      continue;
    }
    if (!entry.name.endsWith(".html") || entry.name === "digital-outputs.html") continue;
    const source = readFileSync(path, "utf8");
    const rel = relative(root, path);
    const meta = source.match(/<meta\s+http-equiv=["']Content-Security-Policy["'][^>]*>/i);
    if (!meta) {
      errors.push(`${rel}: missing meta Content-Security-Policy (fallback for non-Cloudflare hosting)`);
      continue;
    }
    checkPolicy(meta[0], rel);
    checked++;
  }
}
visit(root);

if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
} else {
  console.log(`Cloudflare Web Analytics CSP OK: _headers + ${checked} HTML pages`);
}
