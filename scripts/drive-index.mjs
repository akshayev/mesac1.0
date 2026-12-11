#!/usr/bin/env node
// Builds src/data/generated/archive.json from the "Mesac-Academics" Google Drive folder.
//
//   npm run data:archive              crawl Drive if GOOGLE_API_KEY / GOOGLE_SERVICE_ACCOUNT_JSON is set,
//                                     otherwise reuse the committed snapshot (data/drive-files.json)
//   npm run data:archive -- --fixture ignore the snapshot and rebuild from scripts/fixtures/drive-sample.json
//
// Pipeline: file list (crawl | snapshot | fixture) -> parse -> overrides -> archive.json + report.
// The file list is saved to data/drive-files.json so builds without a key produce the same output.
// Never logs API keys or resource keys.
//
// Safety guards (the run fails, exit 1, and the previous snapshot is kept):
//   - the crawl finds 0 files, or fewer than half the files of the previous real crawl
//     (set ARCHIVE_ALLOW_SHRINK=1 once after a deliberate large clean-up)
//   - any folder still fails after retries (never publish a partial archive)
//   - DEPLOY=1 but no Google credentials (a deploy must always use a fresh crawl)
//
// Mirror and access health (key mode): every visible PDF up to 24 MiB (exact bytes; Cloudflare's limit per
// file is 25 MiB) is copied to public/files/<id>.pdf so the site can show and serve it itself. Files with
// copyRequiresWriterPermission (owner turned off downloads) are never copied. Every other visible file is
// probed with a 1-byte Range request. Problems are listed in data/drive-report.md (visible files only).
// A file is marked `unavailable` only when Drive answers 404 / notFound / insufficientFilePermissions;
// quota and 5xx errors never mark a file. Thresholds (scripts/lib/drive-health.mjs):
//   - DEPLOY=1 and more than 25% of visible files unavailable  -> the run fails
//   - DEPLOY=1 and zero visible files reachable                -> the run fails
//   - otherwise (or without DEPLOY) the same conditions only print a warning
//
// Overrides for tests: MESAC_PROJECT_ROOT (read/write somewhere else), DRIVE_API_BASE (mock server),
// RETRY_BASE_MS (shorter backoff).

import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
  statSync,
  readdirSync,
  rmSync,
  renameSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDocument, clean, formatBytes, isMesacOwner, maskEmail } from "./lib/parse.mjs";
import { classifyAccess, evaluateHealth, MAX_UNAVAILABLE_SHARE } from "./lib/drive-health.mjs";

const ROOT = process.env.MESAC_PROJECT_ROOT
  ? resolve(process.env.MESAC_PROJECT_ROOT)
  : join(dirname(fileURLToPath(import.meta.url)), "..");
const P = {
  env: join(ROOT, ".env"),
  fixture: join(ROOT, "scripts/fixtures/drive-sample.json"),
  snapshot: join(ROOT, "data/drive-files.json"),
  report: join(ROOT, "data/drive-report.md"),
  unsorted: join(ROOT, "data/unsorted.csv"),
  subjects: join(ROOT, "src/data/subjects.json"),
  overrides: join(ROOT, "src/data/archive-overrides.json"),
  out: join(ROOT, "src/data/generated/archive.json"),
  publicFiles: join(ROOT, "public/files"),
  cache: join(ROOT, ".cache/files"),
};

/** Largest file copied to the site: 24 MiB, compared in exact bytes (Cloudflare's limit is 25 MiB). */
const MIRROR_MAX_BYTES = 24 * 1024 * 1024;
const CONCURRENCY = 4;
const FOLDER_MIME = "application/vnd.google-apps.folder";
const SHORTCUT_MIME = "application/vnd.google-apps.shortcut";
const FIELDS =
  "id,name,mimeType,size,modifiedTime,owners(emailAddress),resourceKey,parents,copyRequiresWriterPermission";

if (existsSync(P.env)) process.loadEnvFile(P.env);

const args = new Set(process.argv.slice(2));
const API_KEY = process.env.GOOGLE_API_KEY?.trim() || "";
const SA_JSON = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim() || "";
const ROOT_ID = process.env.DRIVE_ROOT_ID?.trim() || "1O_Q5coUAKKpSu3Egmz5YOu9MzdPxyiR6";
const HAS_CREDENTIALS = Boolean(API_KEY || SA_JSON);
const DEPLOYING = ["1", "true"].includes(String(process.env.DEPLOY ?? "").toLowerCase());
const ALLOW_SHRINK = ["1", "true"].includes(
  String(process.env.ARCHIVE_ALLOW_SHRINK ?? "").toLowerCase(),
);
const API_BASE = (
  process.env.DRIVE_API_BASE?.trim() || "https://www.googleapis.com/drive/v3"
).replace(/\/+$/, "");
const RETRY_BASE_MS = Number(process.env.RETRY_BASE_MS) || 500;
/** Drive ids are letters, digits, "-" and "_". Anything else is refused (it would end up in a query and a file path). */
const SAFE_ID = /^[A-Za-z0-9_-]{10,200}$/;

const readJson = (p, fallback) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : fallback);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function writeIfChanged(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  if (existsSync(path) && readFileSync(path, "utf8") === content) return false;
  writeFileSync(path, content);
  return true;
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

// ---------------------------------------------------------------------------
// Drive API (key mode)
// ---------------------------------------------------------------------------

let bearerToken = "";
async function authHeaders(resourceKeys = []) {
  const h = {};
  if (SA_JSON) {
    if (!bearerToken) {
      let GoogleAuth;
      try {
        ({ GoogleAuth } = await import("google-auth-library"));
      } catch {
        throw new Error(
          "GOOGLE_SERVICE_ACCOUNT_JSON is set but google-auth-library is not installed. Run `npm i -D google-auth-library` or use GOOGLE_API_KEY.",
        );
      }
      const auth = new GoogleAuth({
        credentials: JSON.parse(SA_JSON),
        scopes: ["https://www.googleapis.com/auth/drive.readonly"],
      });
      bearerToken = (await (await auth.getClient()).getAccessToken()).token;
    }
    h.Authorization = `Bearer ${bearerToken}`;
  }
  const keys = resourceKeys.filter((r) => r.resourceKey).map((r) => `${r.id}/${r.resourceKey}`);
  if (keys.length) h["X-Goog-Drive-Resource-Keys"] = keys.join(",");
  return h;
}

function apiUrl(path, params) {
  const u = new URL(`${API_BASE}/${path}`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  if (!SA_JSON && API_KEY) u.searchParams.set("key", API_KEY);
  return u;
}

/** fetch with exponential backoff on 403 (rate limit), 429 and 5xx. `label` is what gets logged. */
async function fetchWithRetry(url, headers, label, attempts = 6) {
  for (let i = 0; ; i++) {
    let res;
    try {
      res = await fetch(url, { headers });
    } catch (err) {
      if (i >= attempts - 1) {
        throw Object.assign(new Error(`${label}: network error (${err.code ?? err.name})`), {
          status: 0,
          reason: "network",
        });
      }
      await sleep(2 ** i * RETRY_BASE_MS + Math.random() * (RETRY_BASE_MS * 0.6));
      continue;
    }
    if (res.ok) return res;
    const body = await res.text().catch(() => "");
    const rateLimited =
      res.status === 429 ||
      res.status >= 500 ||
      (res.status === 403 && /rateLimitExceeded|userRateLimitExceeded|backendError/i.test(body));
    if (!rateLimited || i >= attempts - 1) {
      const reason = /"reason":\s*"([^"]+)"/.exec(body)?.[1] ?? "";
      throw Object.assign(new Error(`${label}: HTTP ${res.status} ${reason}`.trim()), {
        status: res.status,
        reason,
      });
    }
    const wait = 2 ** i * RETRY_BASE_MS + Math.random() * (RETRY_BASE_MS * 0.6);
    console.warn(`  ${label}: HTTP ${res.status}, retrying in ${Math.round(wait)} ms`);
    await sleep(wait);
  }
}

async function listChildren(folder) {
  const out = [];
  let pageToken = "";
  do {
    const params = {
      q: `'${folder.id}' in parents and trashed = false`,
      fields: `nextPageToken,files(${FIELDS})`,
      pageSize: "1000",
      supportsAllDrives: "true",
      includeItemsFromAllDrives: "true",
    };
    if (pageToken) params.pageToken = pageToken;
    const res = await fetchWithRetry(
      apiUrl("files", params),
      await authHeaders([folder]),
      `list ${folder.path.join("/") || "(root)"}`,
    );
    const json = await res.json();
    out.push(...(json.files ?? []));
    pageToken = json.nextPageToken ?? "";
  } while (pageToken);
  return out;
}

async function crawl() {
  const files = [];
  const skipped = [];
  let level = [{ id: ROOT_ID, path: [], resourceKey: "" }];
  let folders = 0;
  while (level.length) {
    folders += level.length;
    const children = await mapLimit(level, CONCURRENCY, listChildren);
    const nextLevel = [];
    level.forEach((folder, i) => {
      for (const f of children[i]) {
        const path = [...folder.path, f.name];
        if (!SAFE_ID.test(String(f.id ?? ""))) {
          skipped.push({ path: path.map(clean).join("/"), mimeType: "unsafe id (ignored)" });
          continue;
        }
        if (f.mimeType === FOLDER_MIME) {
          nextLevel.push({ id: f.id, path, resourceKey: f.resourceKey ?? "" });
        } else if (
          f.mimeType === SHORTCUT_MIME ||
          String(f.mimeType ?? "").startsWith("application/vnd.google-apps.")
        ) {
          skipped.push({ path: path.map(clean).join("/"), mimeType: f.mimeType });
        } else {
          const owner = f.owners?.[0]?.emailAddress ?? "";
          files.push({
            path,
            id: f.id,
            size: Number(f.size ?? 0),
            mimeType: f.mimeType,
            modifiedTime: f.modifiedTime,
            owner: owner && !isMesacOwner(owner) ? maskEmail(owner) : null,
            ownerKnown: Boolean(owner),
            ...(f.resourceKey ? { resourceKey: f.resourceKey } : {}),
            ...(f.copyRequiresWriterPermission ? { copyRequiresWriterPermission: true } : {}),
          });
        }
      }
    });
    level = nextLevel;
  }
  console.log(`  crawled ${folders} folders, ${files.length} files, ${skipped.length} skipped`);
  return { files, skipped };
}

// ---------------------------------------------------------------------------
// Mirror (key mode only)
// ---------------------------------------------------------------------------

const isPdfFile = (f) => f.mimeType === "application/pdf" || /\.pdf$/i.test(f.path.at(-1));
/** Copied to the site: a PDF of known size up to the cap whose owner allows downloads. */
const mirrorable = (f) =>
  isPdfFile(f) && !f.copyRequiresWriterPermission && f.size > 0 && f.size <= MIRROR_MAX_BYTES;

/**
 * Copies every mirrorable visible PDF to public/files and probes every other visible file with a 1-byte
 * Range request. Returns one result per document: { id, reachable, mirrored, problem?, tooBig? }.
 */
async function mirror(docs, filesById) {
  mkdirSync(P.cache, { recursive: true });
  mkdirSync(P.publicFiles, { recursive: true });
  let fetched = 0;
  let reused = 0;
  let failed = 0;
  let probed = 0;
  const results = await mapLimit(docs, CONCURRENCY, async (d) => {
    const f = filesById.get(d.driveFileId);
    const result = { id: f.id, reachable: false, mirrored: false };
    if (!mirrorable(f)) {
      try {
        const res = await fetchWithRetry(
          apiUrl(`files/${f.id}`, { alt: "media", supportsAllDrives: "true" }),
          { ...(await authHeaders([f])), Range: "bytes=0-0" },
          `check ${d.sourcePath}`,
          3,
        );
        await res.arrayBuffer().catch(() => null);
        result.reachable = true;
      } catch (err) {
        result.problem = { status: err.status ?? 0, reason: err.reason ?? "" };
      }
      probed++;
      return result;
    }
    const stamp = String(f.modifiedTime ?? "").replace(/[^0-9]/g, "") || "0";
    const cacheName = `${f.id}-${stamp}.pdf`;
    const cached = join(P.cache, cacheName);
    const target = join(P.publicFiles, `${f.id}.pdf`);
    try {
      if (!existsSync(cached)) {
        const res = await fetchWithRetry(
          apiUrl(`files/${f.id}`, { alt: "media", supportsAllDrives: "true" }),
          await authHeaders([f]),
          `download ${d.sourcePath}`,
        );
        const body = Buffer.from(await res.arrayBuffer());
        if (body.length > MIRROR_MAX_BYTES) {
          // Drive's listed size was wrong: never publish a file over the cap.
          result.reachable = true;
          result.tooBig = body.length;
          throw new Error(`download ${d.sourcePath}: ${body.length} bytes is over the cap`);
        }
        if (body.length === 0) {
          throw Object.assign(new Error(`download ${d.sourcePath}: empty file`), {
            status: 200,
            reason: "empty",
          });
        }
        const tmp = `${cached}.part`;
        writeFileSync(tmp, body);
        renameSync(tmp, cached);
        // Drop stale cache entries for this file.
        for (const old of readdirSync(P.cache)) {
          if (old.startsWith(`${f.id}-`) && old !== cacheName)
            rmSync(join(P.cache, old), { force: true });
        }
        fetched++;
      } else {
        reused++;
      }
      if (!existsSync(target) || statSync(target).size !== statSync(cached).size) {
        copyFileSync(cached, target);
      }
      result.reachable = true;
      result.mirrored = true;
    } catch (err) {
      failed++;
      if (!result.tooBig) result.problem = { status: err.status ?? 0, reason: err.reason ?? "" };
      console.warn(`  mirror failed: ${err.message}`);
    }
    return result;
  });
  // Keep only copies of visible files that are mirrorable and not unavailable (deleted, renamed away,
  // now hidden, now restricted or no longer shared files are removed).
  const keep = new Set(
    results
      .filter((r) => mirrorable(filesById.get(r.id)) && !r.tooBig)
      .filter((r) => !(r.problem && classifyAccess(r.problem.status, r.problem.reason).unavailable))
      .map((r) => `${r.id}.pdf`),
  );
  let pruned = 0;
  for (const name of readdirSync(P.publicFiles)) {
    if (name.endsWith(".pdf") && !keep.has(name)) {
      rmSync(join(P.publicFiles, name), { force: true });
      pruned++;
    }
  }
  console.log(
    `  mirror: ${fetched} downloaded, ${reused} cached, ${failed} failed, ${probed} checked without copying (of ${docs.length} visible), ${pruned} removed`,
  );
  return results;
}

/** Writes this run's findings onto the snapshot files, so builds without a key show the same state. */
function applyAccess(snapshot, results) {
  const byId = new Map(results.map((r) => [r.id, r]));
  for (const f of snapshot.files) {
    delete f.access;
    delete f.unavailable;
    const r = byId.get(f.id);
    if (!r?.problem) continue;
    const c = classifyAccess(r.problem.status, r.problem.reason);
    f.access = { status: r.problem.status, reason: r.problem.reason || c.kind };
    if (c.unavailable) f.unavailable = true;
  }
}

// ---------------------------------------------------------------------------
// Snapshot
// ---------------------------------------------------------------------------

function loadFixture() {
  const { files } = readJson(P.fixture, { files: [] });
  return {
    source: "fixture",
    generatedAt: null,
    rootId: ROOT_ID,
    files: files.map((f) => ({
      path: f.path.split("/"),
      id: f.id,
      size: f.size,
      mimeType: "application/pdf",
      modifiedTime: null,
      owner: f.owner && !isMesacOwner(f.owner) ? maskEmail(f.owner) : null,
      ownerKnown: true,
    })),
    skipped: [],
  };
}

/** Throws (so the run fails and the old snapshot stays) when a fresh crawl looks wrong. */
function guardCrawl(files, previous) {
  if (files.length === 0) {
    throw new Error(
      "the crawl found 0 files. Is DRIVE_ROOT_ID right and the folder shared? Keeping the previous snapshot.",
    );
  }
  const prevCount = previous?.source === "drive" ? (previous.files?.length ?? 0) : 0;
  if (prevCount > 0 && files.length < prevCount * 0.5) {
    const msg = `the crawl found ${files.length} files, less than half of the previous ${prevCount}.`;
    if (!ALLOW_SHRINK) {
      throw new Error(
        `${msg} Keeping the previous snapshot. If files were removed on purpose, run once with ARCHIVE_ALLOW_SHRINK=1.`,
      );
    }
    console.warn(`  ${msg} Continuing because ARCHIVE_ALLOW_SHRINK is set.`);
  }
}

async function getSnapshot() {
  if (DEPLOYING && !HAS_CREDENTIALS) {
    throw new Error(
      "DEPLOY is set but GOOGLE_API_KEY (or GOOGLE_SERVICE_ACCOUNT_JSON) is missing; a deploy needs a fresh crawl.",
    );
  }
  if (HAS_CREDENTIALS) {
    console.log(`data:archive: crawling Drive (${SA_JSON ? "service account" : "API key"})`);
    const { files, skipped } = await crawl();
    guardCrawl(files, readJson(P.snapshot, null));
    return {
      source: "drive",
      generatedAt: new Date().toISOString(),
      rootId: ROOT_ID,
      files,
      skipped,
    };
  }
  if (!args.has("--fixture") && existsSync(P.snapshot)) {
    const snap = readJson(P.snapshot);
    console.log(
      `data:archive: no Google credentials, reusing committed snapshot (source: ${snap.source})`,
    );
    return snap;
  }
  console.log("data:archive: no Google credentials, using scripts/fixtures/drive-sample.json");
  return loadFixture();
}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------

const TYPE_ORDER = [
  "question_paper",
  "internal_paper",
  "syllabus",
  "notes",
  "lab_manual",
  "gate_paper",
];
const semRank = (s) => (typeof s === "number" ? s : 99);
const MONTH_ORDER = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const monthRank = (m) => MONTH_ORDER.indexOf(m);

function buildArchive(snapshot) {
  const subjects = readJson(P.subjects, []);
  const overrides = readJson(P.overrides, {});
  const docs = [];
  const hidden = [];
  const unsorted = [];
  const unparsed = [];
  const unmatched = new Map();
  const confirm = new Set(
    subjects.filter((s) => s.confirm).map((s) => `S${s.semester} · ${s.name}`),
  );
  const foreignOwners = [];
  const seenIds = new Set();

  for (const file of snapshot.files) {
    const { doc, meta } = buildDocument(file, subjects);
    if (file.owner) foreignOwners.push({ path: doc.sourcePath, owner: file.owner });
    if (!meta.kind) {
      unsorted.push({ reason: "unknown folder layout", file, doc });
      continue;
    }
    const o = overrides[file.id];
    let isHidden = meta.hidden;
    if (o) {
      const { hide, ...fields } = o;
      Object.assign(doc, fields);
      if (typeof hide === "boolean") isHidden = hide;
    }
    // Decided before any other bookkeeping so a hidden file's path and id never reach unsorted.csv.
    if (isHidden) {
      hidden.push(doc);
      continue;
    }
    if (meta.unparsed) {
      unparsed.push(doc.sourcePath);
      unsorted.push({ reason: "file name not parsed", file, doc });
    }
    if (meta.unmatchedSubject) {
      unmatched.set(meta.unmatchedSubject, (unmatched.get(meta.unmatchedSubject) ?? 0) + 1);
      unsorted.push({ reason: "subject not in subjects.json", file, doc });
    }

    let id = doc.id;
    for (let n = 7; seenIds.has(id); n++)
      id = `${doc.id.replace(/-[^-]+$/, "")}-${file.id.slice(0, n)}`;
    doc.id = id;
    seenIds.add(id);

    if (existsSync(join(P.publicFiles, `${file.id}.pdf`))) doc.localUrl = `/files/${file.id}.pdf`;
    docs.push(doc);
  }

  docs.sort(
    (a, b) =>
      semRank(a.semester) - semRank(b.semester) ||
      a.subject.localeCompare(b.subject) ||
      TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type) ||
      b.examYear - a.examYear ||
      monthRank(b.examMonth) - monthRank(a.examMonth) ||
      a.title.localeCompare(b.title),
  );

  return { docs, hidden, unsorted, unparsed, unmatched, confirm, foreignOwners };
}

function countBy(items, key) {
  const m = new Map();
  for (const it of items) m.set(key(it), (m.get(key(it)) ?? 0) + 1);
  return [...m.entries()];
}

function writeReport(snapshot, r, health) {
  const ownersKnown = snapshot.files.some((f) => f.ownerKnown);
  const filesById = new Map(snapshot.files.map((f) => [f.id, f]));
  const fileOf = (d) => filesById.get(d.driveFileId) ?? {};
  const summary = {
    source: snapshot.source,
    generatedAt: snapshot.generatedAt,
    files: snapshot.files.length,
    visible: r.docs.length,
    hidden: r.hidden.length,
    unsorted: r.unsorted.length,
    skippedGoogleTypes: snapshot.skipped.length,
    unavailable: r.docs.filter((d) => d.unavailable).length,
  };
  const lines = [
    "# Drive archive report",
    "",
    "Generated by `npm run data:archive`. Do not edit by hand.",
    "",
    "```json",
    JSON.stringify(summary, null, 2),
    "```",
    "",
  ];
  if (snapshot.source === "fixture") {
    lines.push(
      "> **Sample data.** Built from `scripts/fixtures/drive-sample.json`, not a real crawl. Set `GOOGLE_API_KEY` and run `npm run data:archive`.",
      "",
    );
  }

  const table = (title, rows, head = ["", "Count"]) => {
    lines.push(`## ${title}`, "");
    if (!rows.length) return lines.push("_None._", "");
    lines.push(`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`);
    for (const row of rows) lines.push(`| ${row.join(" | ")} |`);
    lines.push("");
  };

  const semLabel = (s) => (typeof s === "number" ? `S${s}` : String(s || "—"));
  table(
    "Visible documents per semester",
    countBy(r.docs, (d) => semLabel(d.semester)),
    ["Semester", "Count"],
  );
  table(
    "Visible documents per kind",
    countBy(r.docs, (d) => d.type),
    ["Kind", "Count"],
  );
  table(
    "Visible documents per subject",
    countBy(r.docs, (d) => `${semLabel(d.semester)} · ${d.subject}`).sort((a, b) =>
      a[0].localeCompare(b[0]),
    ),
    ["Subject", "Count"],
  );
  table(
    "Unparsed file names",
    r.unparsed.map((p) => [`\`${p}\``]),
    ["Path"],
  );
  table(
    "Unmatched subject folders (add to subjects.json aliases)",
    [...r.unmatched.entries()],
    ["Folder", "Files"],
  );
  table(
    "Subject names to confirm (marked confirm: true in subjects.json)",
    [...r.confirm].map((s) => [s]),
    ["Subject"],
  );
  table(
    "Files not owned by mesacusatacademy@gmail.com",
    r.foreignOwners.map((f) => [`\`${f.path}\``, f.owner]),
    ["Path", "Owner (masked)"],
  );
  if (!ownersKnown && snapshot.source === "drive") {
    lines.push(
      "> Drive returned no owner info for this crawl, so the owner check above is incomplete.",
      "",
    );
  }
  // Counts only: the report is uploaded from CI (public repo), so hidden files' names and Drive ids stay out of it.
  table(
    "Hidden files per kind (Data Book, GATE study material; enable one with archive-overrides.json `hide: false`)",
    countBy(r.hidden, (d) => d.type),
    ["Kind", "Count"],
  );
  // Access health: visible files only (their paths and ids are public on the site anyway).
  lines.push(
    "## Access health (can students open the files?)",
    "",
    `Unavailable means Drive answered 404, notFound or insufficientFilePermissions: the site shows "This file isn't shared properly right now" instead of Preview/Download. Fix the sharing in Drive (Anyone with the link: Viewer). Quota and server errors never mark a file. A deploy (DEPLOY=1) fails when more than ${MAX_UNAVAILABLE_SHARE * 100}% of visible files are unavailable or none can be reached.`,
    "",
  );
  if (health) {
    lines.push(
      `Checked this run: ${r.docs.length} visible, ${health.reachable} reachable, ${summary.unavailable} unavailable, ${r.docs.filter((d) => d.localUrl).length} copied to the site.`,
      "",
    );
  } else {
    lines.push(
      "Not checked this run (no Google credentials): flags are from the last real crawl.",
      "",
    );
  }
  const cell = (d) => [`\`${d.sourcePath}\``, `\`${d.driveFileId}\``];
  table(
    "Unavailable files (not shared publicly)",
    r.docs
      .filter((d) => d.unavailable)
      .map((d) => [...cell(d), String(fileOf(d).access?.status ?? ""), "not shared publicly"]),
    ["Path", "Drive id", "HTTP", "Reason"],
  );
  table(
    "Could not be downloaded (other errors; not marked unavailable)",
    r.docs
      .filter((d) => !d.unavailable && fileOf(d).access)
      .map((d) => {
        const a = fileOf(d).access;
        return [...cell(d), String(a.status), classifyAccess(a.status, a.reason).label];
      }),
    ["Path", "Drive id", "HTTP", "Reason"],
  );
  const overCap = new Map(
    (health?.results ?? []).filter((x) => x.tooBig).map((x) => [x.id, x.tooBig]),
  );
  table(
    `Over the size cap (24 MiB = ${MIRROR_MAX_BYTES} bytes; shown through Drive only)`,
    r.docs
      .filter((d) => Number(fileOf(d).size) > MIRROR_MAX_BYTES || overCap.has(d.driveFileId))
      .map((d) => [
        ...cell(d),
        formatBytes(overCap.get(d.driveFileId) ?? fileOf(d).size) || String(fileOf(d).size ?? ""),
      ]),
    ["Path", "Drive id", "Size"],
  );
  table(
    "Download restricted by owner (copyRequiresWriterPermission; read in Drive only)",
    r.docs.filter((d) => d.downloadRestricted).map((d) => cell(d)),
    ["Path", "Drive id"],
  );
  if (snapshot.source === "drive") {
    table(
      "Missing metadata (size, type or modified time; not copied to the site)",
      r.docs
        .map((d) => {
          const f = fileOf(d);
          const missing = [
            !(Number(f.size) > 0) && "size",
            !f.mimeType && "mimeType",
            !f.modifiedTime && "modifiedTime",
          ].filter(Boolean);
          return missing.length ? [...cell(d), missing.join(", ")] : null;
        })
        .filter(Boolean),
      ["Path", "Drive id", "Missing"],
    );
  }
  table(
    "Skipped Google Docs / shortcuts",
    snapshot.skipped.map((s) => [`\`${s.path}\``, s.mimeType]),
    ["Path", "Type"],
  );

  writeIfChanged(P.report, lines.join("\n"));

  const csvCell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csv = [
    "reason,path,drive_id,size",
    ...r.unsorted.map((u) =>
      [u.reason, u.doc.sourcePath, u.file.id, u.file.size].map(csvCell).join(","),
    ),
  ].join("\n");
  writeIfChanged(P.unsorted, `${csv}\n`);
  return summary;
}

async function main() {
  const snapshot = await getSnapshot();
  let health = null;
  if (HAS_CREDENTIALS) {
    const filesById = new Map(snapshot.files.map((f) => [f.id, f]));
    const results = await mirror(buildArchive(snapshot).docs, filesById);
    applyAccess(snapshot, results);
    health = { reachable: results.filter((r) => r.reachable).length, results };
  }
  writeIfChanged(P.snapshot, `${JSON.stringify(snapshot, null, 2)}\n`);

  const result = buildArchive(snapshot);
  writeIfChanged(P.out, `${JSON.stringify(result.docs, null, 2)}\n`);
  const s = writeReport(snapshot, result, health);
  console.log(
    `data:archive: source=${s.source} visible=${s.visible} hidden=${s.hidden} unsorted=${s.unsorted} unavailable=${s.unavailable} -> src/data/generated/archive.json`,
  );
  if (health) {
    const { problem } = evaluateHealth({
      visible: s.visible,
      unavailable: s.unavailable,
      reachable: health.reachable,
    });
    if (problem && DEPLOYING) throw new Error(problem);
    if (problem) console.warn(`data:archive: warning: ${problem}`);
    else if (s.unavailable > 0) {
      console.warn(
        `data:archive: warning: ${s.unavailable} visible file(s) are not shared properly; see data/drive-report.md`,
      );
    }
  }
}

main().catch((err) => {
  console.error(`data:archive failed: ${err.message}`);
  process.exit(1);
});
