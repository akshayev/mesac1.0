// Content-Security-Policy: one definition (scripts/lib/csp.mjs), the theme-script hash computed at build time
// (scripts/csp.mjs -> src/data/generated/csp.json, public/_headers), headers added by the Worker.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildCsp, CSP_DIRECTIVES, HSTS } from "../lib/csp.mjs";
import { renderDeployConfig } from "../lib/wrangler-config.mjs";
import { THEME_SCRIPT } from "../../src/lib/theme-script.ts";
import { NONCE_HEADER, withNonce, withSecurityHeaders } from "../../src/server/headers.ts";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const read = (rel) => readFileSync(REPO + rel, "utf8");
const csp = JSON.parse(read("src/data/generated/csp.json"));

test("the stored theme-script hash is current (run npm run csp / npm run build after changing the script)", () => {
  const hash = `sha256-${createHash("sha256").update(THEME_SCRIPT, "utf8").digest("base64")}`;
  assert.equal(
    csp.themeScriptHash,
    hash,
    "src/data/generated/csp.json is stale: run `npm run csp`",
  );
  assert.equal(csp.policy, buildCsp({ themeHash: hash }));
});

test("public/_headers carries the same policy, once, for static files", () => {
  const lines = read("public/_headers")
    .split("\n")
    .filter((l) => /Content-Security-Policy:/i.test(l));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].trim(), `Content-Security-Policy: ${csp.policy}`);
});

test("the root shell has exactly one inline script of its own, the hashed theme script", () => {
  const root = read("src/routes/__root.tsx");
  assert.equal((root.match(/dangerouslySetInnerHTML/g) ?? []).length, 1);
  assert.match(root, /dangerouslySetInnerHTML=\{\{ __html: THEME_SCRIPT \}\}/);
  const others = (read("src/lib/error-page.ts").match(/<script/g) ?? []).length;
  assert.equal(others, 0, "the error page has no script");
});

test("policy: the agreed directives, plus the Maps frame, the PDF viewer worker and the nonce on pages", () => {
  const p = buildCsp({ themeHash: "sha256-abc", nonce: "n0nce" });
  for (const part of [
    "default-src 'self'",
    "script-src 'self' https://challenges.cloudflare.com 'sha256-abc' 'nonce-n0nce'",
    "frame-src https://drive.google.com https://www.google.com https://challenges.cloudflare.com",
    "img-src 'self' data: blob: https:",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "frame-ancestors 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ])
    assert.ok(p.includes(part), part);
  assert.doesNotMatch(p, /unsafe-eval|'unsafe-inline'[^;]*script|\*/);
  assert.equal(Object.keys(CSP_DIRECTIVES).length, 12);
  // The PDF viewer runs without WebAssembly (useWasm: false), so no 'wasm-unsafe-eval'.
  assert.doesNotMatch(p, /wasm-unsafe-eval/);
  assert.doesNotMatch(buildCsp({ withScriptSrc: false }), /script-src/);
});

test("Worker headers: CSP with nonce, HSTS on https only, CSP_MODE=off drops only the CSP", async () => {
  const page = () => new Response("<p>x</p>", { headers: { "content-type": "text/html" } });
  const on = withSecurityHeaders(page(), { nonce: "abc", https: true, cspOff: false });
  assert.match(on.headers.get("content-security-policy"), /'nonce-abc'/);
  assert.match(
    on.headers.get("content-security-policy"),
    new RegExp(csp.themeScriptHash.replace(/[+/=]/g, "\\$&")),
  );
  assert.equal(on.headers.get("strict-transport-security"), HSTS);
  assert.equal(HSTS, "max-age=15552000");
  assert.equal(on.headers.get("x-content-type-options"), "nosniff");

  const http = withSecurityHeaders(page(), { nonce: "abc", https: false, cspOff: false });
  assert.equal(http.headers.get("strict-transport-security"), null);

  const off = withSecurityHeaders(page(), { nonce: "abc", https: true, cspOff: true });
  assert.equal(off.headers.get("content-security-policy"), null);
  assert.equal(off.headers.get("x-frame-options"), "SAMEORIGIN");
  assert.equal(off.headers.get("strict-transport-security"), HSTS);

  // A response with its own policy (uploaded photos) keeps it.
  const media = new Response("x", {
    headers: { "content-security-policy": "default-src 'none'; sandbox" },
  });
  assert.equal(
    withSecurityHeaders(media, { nonce: "abc", https: true, cspOff: false }).headers.get(
      "content-security-policy",
    ),
    "default-src 'none'; sandbox",
  );
});

test("the nonce header the router reads is always ours, never the browser's", () => {
  const forged = new Request("https://mesac.example.org/", {
    headers: { [NONCE_HEADER]: "attacker" },
  });
  assert.equal(withNonce(forged, "ours").headers.get(NONCE_HEADER), "ours");
});

test("CSP_MODE=off reaches the Worker in any mode; other values are refused", () => {
  const sheet = renderDeployConfig({ name: "x" }, { CSP_MODE: "off" }, { migrationsDir: "m" });
  assert.equal(sheet.changed, true);
  assert.deepEqual(sheet.config.vars, { CSP_MODE: "off" });
  assert.equal(renderDeployConfig({ name: "x" }, {}, { migrationsDir: "m" }).changed, false);
  assert.ok(
    renderDeployConfig({ name: "x" }, { CSP_MODE: "report" }, { migrationsDir: "m" }).errors.length,
  );
  const back = renderDeployConfig(
    { name: "x", vars: { CSP_MODE: "off" } },
    {},
    { migrationsDir: "m" },
  );
  assert.equal(back.config.vars, undefined, "removing the variable switches the policy back on");
});
