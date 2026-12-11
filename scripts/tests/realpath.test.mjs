// End-to-end tests of the real data scripts (not fixtures) against scripts/tests/mock-google.mjs.
// Each test runs the actual script in a child process with MESAC_PROJECT_ROOT pointing at a temporary
// copy of the inputs, so the repository's own data files are never touched.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BODY_SIZES, IDS, RESOURCE_KEYS, startMockGoogle } from "./mock-google.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const KEY = `test-key-${randomBytes(6).toString("hex")}`;
const TABS = ["team", "achievements", "placements", "alumni", "settings"];

function makeRoot() {
  const root = mkdtempSync(join(tmpdir(), "mesac-realpath-"));
  mkdirSync(join(root, "src/data"), { recursive: true });
  cpSync(join(REPO, "src/data/subjects.json"), join(root, "src/data/subjects.json"));
  cpSync(
    join(REPO, "src/data/archive-overrides.json"),
    join(root, "src/data/archive-overrides.json"),
  );
  cpSync(join(REPO, "scripts/fixtures"), join(root, "scripts/fixtures"), { recursive: true });
  return root;
}

/** Runs a script with a minimal environment (no inherited secrets). */
function run(script, root, env = {}, args = []) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [join(REPO, "scripts", script), ...args], {
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        MESAC_PROJECT_ROOT: root,
        RETRY_BASE_MS: "5",
        ...env,
      },
    });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (code) => resolve({ code, out }));
  });
}

const read = (root, rel) => readFileSync(join(root, rel), "utf8");
const readJson = (root, rel) => JSON.parse(read(root, rel));

function allFiles(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...allFiles(p));
    else out.push(p);
  }
  return out;
}

const driveEnv = (mock, extra = {}) => ({
  GOOGLE_API_KEY: KEY,
  DRIVE_ROOT_ID: IDS.root,
  DRIVE_API_BASE: mock.driveBase,
  ...extra,
});

/** A previous real crawl with `n` files, written as the committed snapshot. */
function seedDriveSnapshot(root, n) {
  const snap = {
    source: "drive",
    generatedAt: "2026-01-01T00:00:00.000Z",
    rootId: IDS.root,
    files: Array.from({ length: n }, (_, i) => ({
      path: [
        "S1-8",
        "S5",
        "PYQ",
        "Thermal Engineering",
        "2019 scheme",
        `Thermal Engineering 20${10 + i} Nov (2019 Ad).pdf`,
      ],
      id: `SEEDfile${String(i).padStart(8, "0")}`,
      size: 1000,
      mimeType: "application/pdf",
      modifiedTime: "2026-01-01T00:00:00.000Z",
      owner: null,
      ownerKnown: true,
    })),
    skipped: [],
  };
  mkdirSync(join(root, "data"), { recursive: true });
  const text = `${JSON.stringify(snap, null, 2)}\n`;
  writeFileSync(join(root, "data/drive-files.json"), text);
  return text;
}

// ---------------------------------------------------------------------------
// Drive crawl + mirror
// ---------------------------------------------------------------------------

test("drive: full crawl, retries, resource keys, skipped types, mirror and no key leaks", async () => {
  const mock = await startMockGoogle({ apiKey: KEY });
  const root = makeRoot();
  mkdirSync(join(root, "public/files"), { recursive: true });
  writeFileSync(join(root, "public/files/STALEfile000001.pdf"), "old");
  try {
    const r = await run("drive-index.mjs", root, driveEnv(mock));
    assert.equal(r.code, 0, r.out);

    // Tree walk + pagination: every real file was found (folder with 7 entries = 4 pages).
    const snap = readJson(root, "data/drive-files.json");
    assert.equal(snap.source, "drive");
    const ids = snap.files.map((f) => f.id).sort();
    assert.deepEqual(
      ids,
      [
        IDS.dataBook,
        IDS.gateBook,
        IDS.keyed,
        IDS.quota,
        IDS.thermalNov2021,
        IDS.thermalJan2023,
        IDS.restricted,
        IDS.notShared,
        IDS.noPermission,
        IDS.serverError,
        IDS.exactCap,
        IDS.overCap,
        IDS.liar,
        IDS.noMeta,
      ].sort(),
    );
    const pages = mock.requests.filter(
      (q) => q.path === "/drive/v3/files" && q.query.q?.includes("FOLDERscheme201"),
    );
    assert.equal(pages.length, 4, "expected 4 pages for the 7-item folder");
    for (const q of mock.requests.filter((x) => x.path === "/drive/v3/files")) {
      assert.match(q.query.q, /^'[A-Za-z0-9_-]+' in parents and trashed = false$/);
      assert.equal(q.query.pageSize, "1000");
      assert.match(q.query.fields, /^nextPageToken,files\(.*\bresourceKey\b.*\)$/);
      assert.match(q.query.fields, /\bcopyRequiresWriterPermission\b/);
      assert.ok(!/capabilities/.test(q.query.fields), "capabilities are never requested");
    }
    assert.equal(pages[0].query.pageToken, undefined);
    assert.deepEqual(
      pages.slice(1).map((q) => q.query.pageToken),
      ["2", "4", "6"],
    );

    // Retries: the 403 rateLimitExceeded and the 500 were both retried until they succeeded.
    const listed = (id) =>
      mock.requests.filter((q) => q.path === "/drive/v3/files" && q.query.q?.includes(id)).length;
    assert.equal(listed("FOLDERpyq5xx01"), 2);
    assert.equal(listed("FOLDERsem5xx01"), 2);
    assert.match(r.out, /HTTP 403, retrying/);
    assert.match(r.out, /HTTP 500, retrying/);

    // Resource keys: sent when listing the keyed folder and when downloading the keyed file.
    const keyedList = mock.requests.find(
      (q) => q.path === "/drive/v3/files" && q.query.q?.includes(IDS.thermalFolder),
    );
    assert.equal(
      keyedList.headers["x-goog-drive-resource-keys"],
      `${IDS.thermalFolder}/${RESOURCE_KEYS[IDS.thermalFolder]}`,
    );
    const keyedDownload = mock.requests.find((q) => q.path === `/drive/v3/files/${IDS.keyed}`);
    assert.equal(
      keyedDownload.headers["x-goog-drive-resource-keys"],
      `${IDS.keyed}/${RESOURCE_KEYS[IDS.keyed]}`,
    );
    // Every Drive request carried the key.
    for (const q of mock.requests) assert.equal(q.query.key, KEY, q.path);

    // Shortcut, Google Doc and the unsafe id were skipped and reported.
    const skipped = snap.skipped.map((s) => s.mimeType);
    assert.ok(skipped.includes("application/vnd.google-apps.shortcut"));
    assert.ok(skipped.includes("application/vnd.google-apps.document"));
    assert.ok(skipped.includes("unsafe id (ignored)"));
    const report = read(root, "data/drive-report.md");
    assert.match(report, /"source": "drive"/);
    assert.match(report, /Shortcut to papers/);
    assert.match(report, /Thermal notes/);

    // Mirror: only small, visible PDFs; quota failure and 25 MB file have no localUrl.
    const docs = readJson(root, "src/data/generated/archive.json");
    const byId = Object.fromEntries(docs.map((d) => [d.driveFileId, d]));
    assert.equal(byId[IDS.thermalNov2021].localUrl, `/files/${IDS.thermalNov2021}.pdf`);
    assert.equal(byId[IDS.keyed].localUrl, `/files/${IDS.keyed}.pdf`);
    assert.equal(byId[IDS.keyed].resourceKey, RESOURCE_KEYS[IDS.keyed]);
    assert.equal(byId[IDS.quota].localUrl, undefined);
    assert.equal(byId[IDS.thermalJan2023].localUrl, undefined);
    assert.ok(!mock.state.downloads.has(IDS.thermalJan2023), "25 MB file must not be downloaded");
    assert.equal(mock.state.probes.get(IDS.thermalJan2023), 1, "25 MB file is checked with 1 byte");
    assert.match(r.out, /downloadQuotaExceeded/);

    // Hidden kinds (Data Book, GATE study material) are not published, not downloaded, not in
    // public/files, and their names/ids are not in the reports (which CI uploads publicly).
    for (const id of [IDS.dataBook, IDS.gateBook]) {
      assert.equal(byId[id], undefined);
      assert.ok(!mock.state.downloads.has(id));
      for (const rel of ["data/drive-report.md", "data/unsorted.csv"]) {
        assert.ok(!read(root, rel).includes(id), `${id} in ${rel}`);
      }
    }
    assert.ok(!docs.some((d) => d.type === "reference" || d.type === "gate_material"));
    assert.ok(!/Data Book\.pdf|Heat Transfer\.pdf/.test(report), "hidden file name in report");
    assert.match(report, /\| reference \| 1 \|/);
    assert.match(report, /\| gate_material \| 1 \|/);
    const published = readdirSync(join(root, "public/files")).sort();
    assert.deepEqual(
      published,
      [`${IDS.keyed}.pdf`, `${IDS.thermalNov2021}.pdf`, `${IDS.exactCap}.pdf`].sort(),
    );
    assert.ok(!published.includes("STALEfile000001.pdf"), "stale mirrored copies are removed");

    // The API key never ends up in a file or in the log.
    assert.ok(!r.out.includes(KEY), "key printed to the log");
    for (const file of allFiles(root)) {
      assert.ok(!readFileSync(file).includes(KEY), `key found in ${file}`);
    }
  } finally {
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("drive: mirror only downloads new or changed files", async () => {
  const mock = await startMockGoogle({ apiKey: KEY });
  const root = makeRoot();
  try {
    assert.equal((await run("drive-index.mjs", root, driveEnv(mock))).code, 0);
    assert.equal(mock.state.downloads.get(IDS.thermalNov2021), 1);
    assert.equal(mock.state.downloads.get(IDS.keyed), 1);

    assert.equal((await run("drive-index.mjs", root, driveEnv(mock))).code, 0);
    assert.equal(mock.state.downloads.get(IDS.thermalNov2021), 1, "unchanged file re-downloaded");
    assert.equal(mock.state.downloads.get(IDS.keyed), 1);

    const file = mock.state.tree.FOLDERscheme201.find((f) => f.id === IDS.thermalNov2021);
    file.modifiedTime = "2026-02-02T00:00:00.000Z";
    assert.equal((await run("drive-index.mjs", root, driveEnv(mock))).code, 0);
    assert.equal(mock.state.downloads.get(IDS.thermalNov2021), 2, "changed file not re-downloaded");
    assert.equal(mock.state.downloads.get(IDS.keyed), 1);
    assert.equal(
      readdirSync(join(root, ".cache/files")).filter((f) => f.startsWith(IDS.thermalNov2021))
        .length,
      1,
    );
  } finally {
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("drive: access health (24 MiB cap in exact bytes, restricted, unavailable, quota, 5xx, metadata)", async () => {
  const mock = await startMockGoogle({ apiKey: KEY });
  const root = makeRoot();
  try {
    const r = await run("drive-index.mjs", root, driveEnv(mock));
    assert.equal(r.code, 0, r.out);
    const docs = readJson(root, "src/data/generated/archive.json");
    const byId = Object.fromEntries(docs.map((d) => [d.driveFileId, d]));
    const snap = readJson(root, "data/drive-files.json");
    const file = (id) => snap.files.find((f) => f.id === id);

    // Exactly 24 MiB is copied; 24 MiB + 1 (listed) is never downloaded; a file that turns out to be
    // 24 MiB + 1 is downloaded but refused and not published.
    assert.equal(byId[IDS.exactCap].localUrl, `/files/${IDS.exactCap}.pdf`);
    assert.equal(
      statSync(join(root, `public/files/${IDS.exactCap}.pdf`)).size,
      BODY_SIZES[IDS.exactCap],
    );
    assert.ok(!mock.state.downloads.has(IDS.overCap));
    assert.equal(mock.state.probes.get(IDS.overCap), 1);
    assert.equal(byId[IDS.overCap].localUrl, undefined);
    assert.equal(mock.state.downloads.get(IDS.liar), 1);
    assert.equal(byId[IDS.liar].localUrl, undefined);
    assert.ok(!existsSync(join(root, `public/files/${IDS.liar}.pdf`)));
    assert.ok(!existsSync(join(root, `.cache/files/${IDS.liar}-20250101000000000.pdf`)));

    // copyRequiresWriterPermission: kept in the snapshot, Download turned off, never downloaded or copied.
    assert.equal(file(IDS.restricted).copyRequiresWriterPermission, true);
    assert.equal(byId[IDS.restricted].downloadRestricted, true);
    assert.equal(byId[IDS.restricted].unavailable, undefined);
    assert.ok(!mock.state.downloads.has(IDS.restricted));
    assert.equal(byId[IDS.restricted].localUrl, undefined);

    // Marking: only 404 / notFound / insufficientFilePermissions make a file unavailable.
    assert.equal(byId[IDS.notShared].unavailable, true);
    assert.equal(byId[IDS.noPermission].unavailable, true);
    assert.deepEqual(file(IDS.notShared).access, { status: 404, reason: "notFound" });
    assert.deepEqual(file(IDS.noPermission).access, {
      status: 403,
      reason: "insufficientFilePermissions",
    });
    for (const id of [IDS.quota, IDS.serverError, IDS.restricted, IDS.thermalNov2021]) {
      assert.equal(byId[id].unavailable, undefined, id);
    }
    assert.deepEqual(file(IDS.quota).access, { status: 403, reason: "downloadQuotaExceeded" });
    assert.deepEqual(file(IDS.serverError).access, { status: 500, reason: "backendError" });

    // Without DEPLOY: 2 of 12 unavailable -> a warning, not a failure.
    assert.match(r.out, /warning: 2 visible file\(s\) are not shared properly/);

    // The report: plain-language reasons, paths and ids of visible files, counts.
    const report = read(root, "data/drive-report.md");
    assert.match(report, /"unavailable": 2/);
    assert.match(report, new RegExp(`${IDS.notShared}\` \\| 404 \\| not shared publicly`));
    assert.match(report, new RegExp(`${IDS.noPermission}\` \\| 403 \\| not shared publicly`));
    assert.match(report, new RegExp(`${IDS.quota}\` \\| 403 \\| quota exceeded, retry tomorrow`));
    assert.match(
      report,
      new RegExp(`${IDS.serverError}\` \\| 500 \\| Drive was busy, retry later`),
    );
    assert.match(report, new RegExp(`## Download restricted by owner[^#]*${IDS.restricted}`));
    assert.match(
      report,
      new RegExp(
        `## Over the size cap[^#]*${IDS.overCap}[^#]*${IDS.liar}|## Over the size cap[^#]*${IDS.liar}[^#]*${IDS.overCap}`,
      ),
    );
    assert.match(report, new RegExp(`## Over the size cap[^#]*${IDS.thermalJan2023}`));
    assert.ok(!new RegExp(`## Over the size cap[^#]*${IDS.exactCap}`).test(report));
    assert.match(
      report,
      new RegExp(`## Missing metadata[^#]*${IDS.noMeta}\` \\| size, modifiedTime`),
    );
    assert.match(report, /Checked this run: 12 visible, \d+ reachable, 2 unavailable/);
    assert.ok(!report.includes(KEY));

    // A build without credentials reuses the snapshot and keeps the same flags.
    const again = await run("drive-index.mjs", root, {});
    assert.equal(again.code, 0, again.out);
    const docs2 = readJson(root, "src/data/generated/archive.json");
    assert.equal(docs2.filter((d) => d.unavailable).length, 2);
    assert.equal(docs2.find((d) => d.driveFileId === IDS.restricted).downloadRestricted, true);
  } finally {
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("drive: a file that is shared again loses its unavailable flag and is copied", async () => {
  const mock = await startMockGoogle({ apiKey: KEY, unshare: [IDS.thermalNov2021] });
  const root = makeRoot();
  try {
    assert.equal((await run("drive-index.mjs", root, driveEnv(mock))).code, 0);
    let doc = readJson(root, "src/data/generated/archive.json").find(
      (d) => d.driveFileId === IDS.thermalNov2021,
    );
    assert.equal(doc.unavailable, true);
    assert.equal(doc.localUrl, undefined);
    await mock.close();

    const mock2 = await startMockGoogle({ apiKey: KEY });
    try {
      assert.equal((await run("drive-index.mjs", root, driveEnv(mock2))).code, 0);
      doc = readJson(root, "src/data/generated/archive.json").find(
        (d) => d.driveFileId === IDS.thermalNov2021,
      );
      assert.equal(doc.unavailable, undefined);
      assert.equal(doc.localUrl, `/files/${IDS.thermalNov2021}.pdf`);
    } finally {
      await mock2.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("drive thresholds: DEPLOY=1 with 2 of 12 unavailable (17%) warns and continues", async () => {
  const mock = await startMockGoogle({ apiKey: KEY });
  const root = makeRoot();
  try {
    const r = await run("drive-index.mjs", root, driveEnv(mock, { DEPLOY: "1" }));
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /warning: 2 visible file\(s\) are not shared properly/);
  } finally {
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("drive thresholds: more than 25% unavailable fails under DEPLOY=1, warns without it", async () => {
  // 2 built-in + 2 more = 4 of 12 (33%).
  const unshare = [IDS.thermalNov2021, IDS.keyed];
  for (const deploy of [true, false]) {
    const mock = await startMockGoogle({ apiKey: KEY, unshare });
    const root = makeRoot();
    try {
      const r = await run("drive-index.mjs", root, driveEnv(mock, deploy ? { DEPLOY: "1" } : {}));
      const msg =
        /4 of 12 visible files \(33%\) are not shared properly \(limit 25%\)\. See data\/drive-report\.md/;
      assert.match(r.out, msg);
      assert.equal(r.code, deploy ? 1 : 0, r.out);
      // The report is written either way, so the failure can be diagnosed.
      assert.match(read(root, "data/drive-report.md"), /"unavailable": 4/);
    } finally {
      await mock.close();
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("drive thresholds: zero reachable files fails under DEPLOY=1 even though quota marks nothing", async () => {
  const mock = await startMockGoogle({ apiKey: KEY, allQuota: true });
  const root = makeRoot();
  try {
    const r = await run("drive-index.mjs", root, driveEnv(mock, { DEPLOY: "1" }));
    assert.equal(r.code, 1, r.out);
    assert.match(
      r.out,
      /none of the 12 visible files could be reached in Drive\. See data\/drive-report\.md/,
    );
    const docs = readJson(root, "src/data/generated/archive.json");
    // Every download answered "quota exceeded", and quota never marks a file unavailable.
    assert.equal(docs.filter((d) => d.unavailable).length, 0);
  } finally {
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("drive: a crawled document matches the fixture-mode document for the same file", async () => {
  const mock = await startMockGoogle({ apiKey: KEY });
  const crawlRoot = makeRoot();
  const fixtureRoot = makeRoot();
  try {
    assert.equal((await run("drive-index.mjs", crawlRoot, driveEnv(mock))).code, 0);
    assert.equal((await run("drive-index.mjs", fixtureRoot, {}, ["--fixture"])).code, 0);
    const pick = (root) => {
      const doc = readJson(root, "src/data/generated/archive.json").find(
        (d) => d.driveFileId === IDS.thermalNov2021,
      );
      const { localUrl, updatedAt, ...rest } = doc;
      return rest;
    };
    assert.deepEqual(pick(crawlRoot), pick(fixtureRoot));
  } finally {
    await mock.close();
    rmSync(crawlRoot, { recursive: true, force: true });
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test("drive: a hidden file is published only when an override sets hide: false", async () => {
  const mock = await startMockGoogle({ apiKey: KEY });
  const root = makeRoot();
  try {
    writeFileSync(
      join(root, "src/data/archive-overrides.json"),
      JSON.stringify({ [IDS.dataBook]: { hide: false } }),
    );
    const r = await run("drive-index.mjs", root, driveEnv(mock));
    assert.equal(r.code, 0, r.out);
    const docs = readJson(root, "src/data/generated/archive.json");
    assert.ok(
      docs.some((d) => d.driveFileId === IDS.dataBook),
      "override did not publish it",
    );
    assert.ok(!docs.some((d) => d.driveFileId === IDS.gateBook));
    assert.ok(existsSync(join(root, `public/files/${IDS.dataBook}.pdf`)));
    assert.ok(!mock.state.downloads.has(IDS.gateBook));
  } finally {
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Drive guards
// ---------------------------------------------------------------------------

test("drive guard: 0 files fails and keeps the previous snapshot", async () => {
  const mock = await startMockGoogle({ apiKey: KEY, empty: true });
  const root = makeRoot();
  try {
    const before = seedDriveSnapshot(root, 4);
    const r = await run("drive-index.mjs", root, driveEnv(mock));
    assert.equal(r.code, 1);
    assert.match(r.out, /0 files/);
    assert.equal(read(root, "data/drive-files.json"), before);
    assert.ok(!existsSync(join(root, "src/data/generated/archive.json")));
  } finally {
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("drive guard: shrinking below half of the previous crawl fails unless allowed", async () => {
  const mock = await startMockGoogle({ apiKey: KEY });
  const root = makeRoot();
  try {
    const before = seedDriveSnapshot(root, 30); // the mock has 14 files
    const r = await run("drive-index.mjs", root, driveEnv(mock));
    assert.equal(r.code, 1);
    assert.match(r.out, /less than half/);
    assert.equal(read(root, "data/drive-files.json"), before);

    const ok = await run("drive-index.mjs", root, driveEnv(mock, { ARCHIVE_ALLOW_SHRINK: "1" }));
    assert.equal(ok.code, 0, ok.out);
    assert.equal(readJson(root, "data/drive-files.json").files.length, 14);
  } finally {
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("drive guard: a folder that keeps failing fails the run (no partial archive)", async () => {
  const mock = await startMockGoogle({ apiKey: KEY, broken: true });
  const root = makeRoot();
  try {
    const before = seedDriveSnapshot(root, 4);
    for (const extra of [{}, { DEPLOY: "1" }]) {
      const r = await run("drive-index.mjs", root, driveEnv(mock, extra));
      assert.equal(r.code, 1, r.out);
      assert.match(r.out, /list Broken: HTTP 500/);
      // It was retried (6 attempts) before giving up.
      assert.ok((r.out.match(/list Broken: HTTP 500, retrying/g) ?? []).length >= 5);
      assert.equal(read(root, "data/drive-files.json"), before);
    }
  } finally {
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("drive guard: DEPLOY=1 without credentials fails instead of reusing a snapshot", async () => {
  const root = makeRoot();
  try {
    seedDriveSnapshot(root, 4);
    const r = await run("drive-index.mjs", root, { DEPLOY: "1" });
    assert.equal(r.code, 1);
    assert.match(r.out, /GOOGLE_API_KEY/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Sheets
// ---------------------------------------------------------------------------

function sheetEnv(mock, extra = {}) {
  return {
    SHEET_TEAM_CSV: mock.sheetUrl("team"),
    SHEET_ACHIEVEMENTS_CSV: mock.sheetUrl("achievements"),
    SHEET_PLACEMENTS_CSV: mock.sheetUrl("placements"),
    SHEET_ALUMNI_CSV: mock.sheetUrl("alumni"),
    SHEET_SETTINGS_CSV: mock.sheetUrl("settings"),
    ...extra,
  };
}

function serveFixtureSheets(mock) {
  for (const tab of TABS) {
    mock.state.sheets[tab] = {
      status: 200,
      body: readFileSync(join(REPO, `scripts/fixtures/sheet-sample/${tab}.csv`), "utf8"),
    };
  }
}

test("sheets: normal tabs become source=sheet", async () => {
  const mock = await startMockGoogle();
  const root = makeRoot();
  try {
    serveFixtureSheets(mock);
    const r = await run("sheet-sync.mjs", root, sheetEnv(mock, { DEPLOY: "1" }));
    assert.equal(r.code, 0, r.out);
    for (const tab of TABS)
      assert.equal(readJson(root, `src/data/generated/${tab}.json`).source, "sheet");
    assert.match(read(root, "data/sheet-report.md"), /"source": "sheet"/);
  } finally {
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  }
});

for (const [label, cfg] of [
  ["an empty body", { status: 200, body: "" }],
  ["HTTP 500", { status: 500, body: "oops" }],
  [
    "an HTML login page",
    { status: 200, body: "<!doctype html><title>Sign in</title>", type: "text/html" },
  ],
]) {
  test(`sheets: ${label} never overwrites a good snapshot (fails under DEPLOY=1)`, async () => {
    const mock = await startMockGoogle();
    const root = makeRoot();
    try {
      serveFixtureSheets(mock);
      assert.equal((await run("sheet-sync.mjs", root, sheetEnv(mock))).code, 0);
      const before = read(root, "src/data/generated/team.json");

      mock.state.sheets.team = cfg;
      const lenient = await run("sheet-sync.mjs", root, sheetEnv(mock));
      assert.equal(lenient.code, 0, lenient.out);
      assert.match(lenient.out, /team: fetch failed/);
      assert.equal(read(root, "src/data/generated/team.json"), before);
      assert.match(read(root, "data/sheet-report.md"), /latest fetch failed/);

      const strict = await run("sheet-sync.mjs", root, sheetEnv(mock, { DEPLOY: "1" }));
      assert.equal(strict.code, 1, strict.out);
      assert.equal(read(root, "src/data/generated/team.json"), before);
    } finally {
      await mock.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
}

test("sheets: a tab losing more than half its rows fails under DEPLOY=1, warns otherwise", async () => {
  const mock = await startMockGoogle();
  const root = makeRoot();
  try {
    serveFixtureSheets(mock);
    assert.equal((await run("sheet-sync.mjs", root, sheetEnv(mock))).code, 0);
    const before = read(root, "src/data/generated/team.json");
    assert.equal(JSON.parse(before).items.length, 6);

    mock.state.sheets.team = {
      status: 200,
      body: "name,role,group,photo,linkedin,email_public,order,visible\nOnly One,Role,Core,,,,1,TRUE\n",
    };
    const strict = await run("sheet-sync.mjs", root, sheetEnv(mock, { DEPLOY: "1" }));
    assert.equal(strict.code, 1);
    assert.match(strict.out, /less than half/);
    assert.equal(read(root, "src/data/generated/team.json"), before);

    const lenient = await run("sheet-sync.mjs", root, sheetEnv(mock));
    assert.equal(lenient.code, 0);
    assert.match(lenient.out, /less than half/);
    assert.equal(readJson(root, "src/data/generated/team.json").items.length, 1);

    // A deliberate drop can be allowed explicitly, even when deploying.
    assert.equal((await run("sheet-sync.mjs", root, sheetEnv(mock))).code, 0);
    mock.state.sheets.team = {
      status: 200,
      body: "name,role,group,photo,linkedin,email_public,order,visible\nNobody,Role,Core,,,,1,FALSE\n",
    };
    const allowed = await run(
      "sheet-sync.mjs",
      root,
      sheetEnv(mock, { DEPLOY: "1", SHEET_ALLOW_SHRINK: "1" }),
    );
    assert.equal(allowed.code, 0, allowed.out);
    assert.equal(readJson(root, "src/data/generated/team.json").items.length, 0);
  } finally {
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("sheets: DEPLOY=1 with a missing SHEET_*_CSV fails", async () => {
  const mock = await startMockGoogle();
  const root = makeRoot();
  try {
    serveFixtureSheets(mock);
    const env = sheetEnv(mock, { DEPLOY: "1" });
    delete env.SHEET_SETTINGS_CSV;
    const r = await run("sheet-sync.mjs", root, env);
    assert.equal(r.code, 1);
    assert.match(r.out, /SHEET_SETTINGS_CSV is not set/);
  } finally {
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("sheets: alumni report has counts and row numbers, never contact details", async () => {
  const mock = await startMockGoogle();
  const root = makeRoot();
  try {
    serveFixtureSheets(mock);
    const r = await run("sheet-sync.mjs", root, sheetEnv(mock, { DEPLOY: "1" }));
    assert.equal(r.code, 0, r.out);
    const report = read(root, "data/sheet-report.md");
    assert.match(report, /"skippedWithoutConsent": \{\s*"alumni": 2/);
    assert.match(report, /\| alumni \| 6 \| warn \| skipped: no consent \|/);
    const snapshot = read(root, "src/data/generated/alumni.json");
    assert.equal(JSON.parse(snapshot).skippedNoConsent, 2);
    assert.doesNotMatch(snapshot, /noconsent|Unconsented|00000009[789]/);
    // (The team tab does quote its own bad cells, so only the alumni lines are checked.)
    const alumniLines = [report, r.out]
      .join("\n")
      .split("\n")
      .filter((l) => /alumni/i.test(l));
    assert.ok(alumniLines.length >= 7);
    assert.doesNotMatch(alumniLines.join("\n"), /@|not-an-email|call me|00000/);
    assert.doesNotMatch(report + r.out, /sample\.\w+@|00000 ?000/);
  } finally {
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("sheets: alumni losing more than half its rows keeps the old snapshot under DEPLOY=1", async () => {
  const mock = await startMockGoogle();
  const root = makeRoot();
  try {
    serveFixtureSheets(mock);
    assert.equal((await run("sheet-sync.mjs", root, sheetEnv(mock))).code, 0);
    const before = read(root, "src/data/generated/alumni.json");
    // Consent withdrawn from every row but one.
    mock.state.sheets.alumni = {
      status: 200,
      body: "name,consent\nSAMPLE One,TRUE\nSAMPLE Two,FALSE\n",
    };
    const strict = await run("sheet-sync.mjs", root, sheetEnv(mock, { DEPLOY: "1" }));
    assert.equal(strict.code, 1, strict.out);
    assert.match(strict.out, /alumni: only 1 entries, less than half/);
    assert.equal(read(root, "src/data/generated/alumni.json"), before);
    const allowed = await run(
      "sheet-sync.mjs",
      root,
      sheetEnv(mock, { DEPLOY: "1", SHEET_ALLOW_SHRINK: "1" }),
    );
    assert.equal(allowed.code, 0, allowed.out);
    assert.equal(readJson(root, "src/data/generated/alumni.json").items.length, 1);
  } finally {
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("sheets: a header-only alumni tab is a valid, empty, real source", async () => {
  const mock = await startMockGoogle();
  const root = makeRoot();
  try {
    serveFixtureSheets(mock);
    mock.state.sheets.alumni = { status: 200, body: "name,consent,visible\n" };
    const r = await run("sheet-sync.mjs", root, sheetEnv(mock, { DEPLOY: "1" }));
    assert.equal(r.code, 0, r.out);
    const snapshot = readJson(root, "src/data/generated/alumni.json");
    assert.deepEqual([snapshot.source, snapshot.items], ["sheet", []]);
  } finally {
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("sheets: only alumni on sample data still blocks the deploy check", async () => {
  const mock = await startMockGoogle();
  const root = makeRoot();
  try {
    serveFixtureSheets(mock);
    const env = sheetEnv(mock);
    delete env.SHEET_ALUMNI_CSV;
    assert.equal((await run("sheet-sync.mjs", root, env)).code, 0);
    writeFileSync(join(root, "data/drive-report.md"), '{ "source": "drive" }');
    const r = await run("check-deploy.mjs", root, {
      DEPLOY: "1",
      SITE_URL: "https://real.example.org",
      CHECK_DEPLOY_DATA_DIR: join(root, "data"),
    });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /sheet-report\.md says "source": "fixture"/);
    assert.match(r.out, /SHEET_\*_CSV/);
  } finally {
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("sheets: in admin dashboard mode (D1_DATABASE_ID set) Sheet problems do not stop the deploy", async () => {
  const mock = await startMockGoogle();
  const root = makeRoot();
  try {
    serveFixtureSheets(mock);
    const env = sheetEnv(mock, {
      DEPLOY: "1",
      D1_DATABASE_ID: "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e",
    });
    delete env.SHEET_SETTINGS_CSV;
    mock.state.sheets.team = { status: 500, body: "oops" };
    const r = await run("sheet-sync.mjs", root, env);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /admin dashboard mode/);
    assert.match(r.out, /SHEET_SETTINGS_CSV is not set/);
  } finally {
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("mock server is test-only: nothing in src imports it", () => {
  const hits = allFiles(join(REPO, "src")).filter(
    (f) => /\.(ts|tsx)$/.test(f) && readFileSync(f, "utf8").includes("mock-google"),
  );
  assert.deepEqual(hits, []);
  assert.ok(statSync(join(REPO, "scripts/tests/mock-google.mjs")).isFile());
});
