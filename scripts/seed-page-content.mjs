#!/usr/bin/env node
// Starting page content for the admin dashboard (hero, About, Department, Contact texts and the activity,
// program and laboratory lists), run by the deploy workflow after the database migrations.
//
// Safe to run on every deploy: it inserts only missing settings and fills only empty tables, and only once
// (see scripts/lib/page-seed.mjs). It never changes or deletes what editors have saved.
//
// Runs `wrangler d1 execute DB --remote --file <tmp>` without a shell.
//   --dry-run   check the built-in content and print the statement count, run nothing

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pageSeedSql } from "./lib/page-seed.mjs";

const CONFIG = process.env.WRANGLER_CONFIG || ".output/server/wrangler.json";

let sql;
try {
  sql = pageSeedSql();
} catch (err) {
  console.error(`seed-page-content: ${err.message}. Nothing was changed.`);
  process.exit(1);
}
const statements = sql.split("\n").filter((l) => l.startsWith("INSERT")).length;
if (process.argv.includes("--dry-run")) {
  console.log(`seed-page-content: ${statements} statements; dry run, nothing executed.`);
  process.exit(0);
}

const dir = mkdtempSync(join(tmpdir(), "mesac-page-seed-"));
const file = join(dir, "page-seed.sql");
try {
  writeFileSync(file, sql, { mode: 0o600 });
  const r = spawnSync(
    "npx",
    [
      "--no-install",
      "wrangler",
      "d1",
      "execute",
      "DB",
      "--remote",
      "--file",
      file,
      "--config",
      CONFIG,
    ],
    { stdio: ["ignore", "ignore", "inherit"], env: process.env },
  );
  if (r.status !== 0) {
    console.error("seed-page-content: wrangler d1 execute failed.");
    process.exit(r.status ?? 1);
  }
  console.log(
    "seed-page-content: done (inserted only where nothing was there yet; never on a second run).",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
