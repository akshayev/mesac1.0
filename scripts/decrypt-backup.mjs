#!/usr/bin/env node
// Turns a downloaded backup (mesac-admin-....sql.gz.enc) back into SQL, for a restore
// (docs/OWNERS-START-HERE.md, Part D). The passphrase is read from BACKUP_PASSPHRASE, never typed on the
// command line:
//
//   read -s BACKUP_PASSPHRASE && export BACKUP_PASSPHRASE
//   node scripts/decrypt-backup.mjs mesac-admin-2026-12-06-21-00.sql.gz.enc
//
// It first checks <file>.hmac (tamper check; --verify-only stops there). Older backups without one need
// --skip-hmac-check.
//
// Writes mesac-admin-....sql next to it. That file contains personal data: delete it after the restore.

import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { existsSync } from "node:fs";
import { decryptArgs, hmacMatches, openssl } from "./lib/backup.mjs";

const args = process.argv.slice(2);
const verifyOnly = args.includes("--verify-only");
const skipCheck = args.includes("--skip-hmac-check");
const input = args.find((a) => !a.startsWith("--"));
if (!input || !input.endsWith(".sql.gz.enc")) {
  console.error(
    "usage: node scripts/decrypt-backup.mjs <backup.sql.gz.enc>  (BACKUP_PASSPHRASE in the environment)",
  );
  process.exit(1);
}
if (!process.env.BACKUP_PASSPHRASE) {
  console.error("decrypt-backup: set BACKUP_PASSPHRASE first.");
  process.exit(1);
}
// The tamper check comes first: a changed file (or a wrong passphrase) is refused before anything is decrypted.
const hmacFile = `${input}.hmac`;
if (existsSync(hmacFile)) {
  if (!hmacMatches(input, readFileSync(hmacFile, "utf8"), process.env.BACKUP_PASSPHRASE)) {
    console.error(
      "decrypt-backup: the tamper check failed (the file was changed, or the passphrase is wrong).",
    );
    process.exit(1);
  }
  console.log("decrypt-backup: tamper check OK.");
} else if (!skipCheck) {
  console.error(
    `decrypt-backup: ${hmacFile} is missing (keep it next to the backup). For a backup made before the`,
  );
  console.error("tamper check existed, add --skip-hmac-check.");
  process.exit(1);
}
if (verifyOnly) process.exit(0);
const gz = input.replace(/\.enc$/, "");
const sql = gz.replace(/\.gz$/, "");
try {
  if (!openssl(decryptArgs(input, gz), process.env.BACKUP_PASSPHRASE)) {
    console.error("decrypt-backup: could not decrypt (wrong passphrase or damaged file).");
    process.exit(1);
  }
  writeFileSync(sql, gunzipSync(readFileSync(gz)), { mode: 0o600 });
  console.log(`decrypt-backup: wrote ${sql} (contains personal data: delete it after use)`);
} finally {
  rmSync(gz, { force: true });
}
