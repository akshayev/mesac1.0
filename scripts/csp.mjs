#!/usr/bin/env node
// Build step (part of "prebuild"): hashes the inline theme script (src/lib/theme-script.ts) and writes
//   src/data/generated/csp.json   { themeScriptHash, policy } read by the Worker (src/server/headers.ts)
//   public/_headers               the same policy for static files (the Content-Security-Policy line)
// Both outputs are deterministic, so a build changes them only when the script or the policy changes.

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildCsp } from "./lib/csp.mjs";
import { THEME_SCRIPT } from "../src/lib/theme-script.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const writeIfChanged = (path, text) => {
  let old = null;
  try {
    old = readFileSync(path, "utf8");
  } catch {
    /* new file */
  }
  if (old !== text) writeFileSync(path, text);
};

export const themeScriptHash = (text) =>
  `sha256-${createHash("sha256").update(text, "utf8").digest("base64")}`;

const hash = themeScriptHash(THEME_SCRIPT);
const policy = buildCsp({ themeHash: hash });
writeIfChanged(
  join(ROOT, "src/data/generated/csp.json"),
  `${JSON.stringify({ themeScriptHash: hash, policy }, null, 2)}\n`,
);

const headersFile = join(ROOT, "public/_headers");
const lines = readFileSync(headersFile, "utf8").split("\n");
const start = lines.indexOf("/*");
if (start < 0) throw new Error("public/_headers has no /* section");
const line = `  Content-Security-Policy: ${policy}`;
const existing = lines.findIndex((l, i) => i > start && l.startsWith("  Content-Security-Policy:"));
if (existing >= 0) lines[existing] = line;
else lines.splice(start + 1, 0, line);
writeIfChanged(headersFile, lines.join("\n"));
console.log(`csp: theme script ${hash}`);
