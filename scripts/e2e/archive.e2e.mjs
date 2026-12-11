#!/usr/bin/env node
// Browser test of the archive's preview and download at phone width (390 x 844, touch), against the real
// built site served by `npm run preview` (the Worker, with its headers).
//
//   npm run test:e2e                    build with sample data, serve on :8787, run, clean up
//   E2E_BASE_URL=http://127.0.0.1:8787 npm run test:e2e
//                                       use a server that is already running (with the setup below done)
//   E2E_SHOTS=/some/dir                 also save screenshots there
//   CHROME_PATH=/path/to/chrome         browser to use if Playwright's own is not installed
//
// Setup (done automatically unless E2E_BASE_URL is set; everything is undone afterwards):
//   - scripts/fixtures/sample.pdf (3 pages) is copied to public/files/ as the "own copy" of
//     Thermal Engineering, November 2021
//   - src/data/archive-overrides.json temporarily marks one paper unavailable and one download-restricted
//
// Checks: built-in viewer (page n/N, next/previous, arrow keys, zoom, fit width, touch scroll), Download
// with a readable file name from the site itself, fallback to Drive's viewer when the own copy fails,
// "Preview not loading?" after 8 s, in-app browser tip, unavailable and restricted states, no horizontal
// overflow, and zero Content-Security-Policy violations on every page visited.

import { spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const OWN_COPY = "1M6LYe8EM_TwnN3VSuo2hhMwJmZI2_wta"; // Thermal Engineering, November 2021
const DRIVE_ONLY = "1Xr7BZT-R1n2LaPmI9MbVgbABsRFmdniU"; // Fluid Mechanics, November 2023
const UNAVAILABLE = "1Gp_Hm0zD0KlecZSNGBjAxpHCinOsPnm0"; // Fluid Mechanics, February 2022
const RESTRICTED = "1QdxLJljqLEBvrz3r6u23mGJnoWWR72r4"; // Machine Science and Machine Tools, November 2021
const SHOTS = process.env.E2E_SHOTS || "";
const IN_APP_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 300.0.0.0";

const overridesPath = join(ROOT, "src/data/archive-overrides.json");
const pdfTarget = join(ROOT, "public/files", `${OWN_COPY}.pdf`);

function sh(cmd, args) {
  const r = spawnSync(cmd, args, {
    cwd: ROOT,
    stdio: "inherit",
    env: { PATH: process.env.PATH, HOME: process.env.HOME },
  });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed`);
}

function setUp() {
  const original = readFileSync(overridesPath, "utf8");
  const overrides = JSON.parse(original);
  overrides[UNAVAILABLE] = { ...(overrides[UNAVAILABLE] ?? {}), unavailable: true };
  overrides[RESTRICTED] = { ...(overrides[RESTRICTED] ?? {}), downloadRestricted: true };
  writeFileSync(overridesPath, `${JSON.stringify(overrides, null, 2)}\n`);
  mkdirSync(dirname(pdfTarget), { recursive: true });
  copyFileSync(join(ROOT, "scripts/fixtures/sample.pdf"), pdfTarget);
  return () => {
    writeFileSync(overridesPath, original);
    rmSync(pdfTarget, { force: true });
    // Rebuild the generated archive without the test changes, so the working tree is clean again.
    sh("npm", ["run", "-s", "data:archive"]);
  };
}

async function startServer() {
  sh("npm", ["run", "build"]);
  const child = spawn("npm", ["run", "preview"], {
    cwd: ROOT,
    env: { PATH: process.env.PATH, HOME: process.env.HOME },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  const base = "http://127.0.0.1:8787";
  for (let i = 0; i < 360; i++) {
    try {
      if ((await fetch(`${base}/archive`)).ok)
        return { base, stop: () => process.kill(-child.pid) };
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  process.kill(-child.pid);
  throw new Error(`preview server did not start:\n${log.slice(-2000)}`);
}

async function launch() {
  try {
    return await chromium.launch();
  } catch (err) {
    const cache = join(homedir(), ".cache/ms-playwright");
    const candidates = [
      process.env.CHROME_PATH,
      ...(existsSync(cache)
        ? readdirSync(cache)
            .filter((d) => /^chromium-\d+$/.test(d))
            .sort()
            .reverse()
            .map((d) => join(cache, d, "chrome-linux64/chrome"))
        : []),
      "/usr/bin/google-chrome",
      "/usr/bin/chromium",
    ].filter((p) => p && existsSync(p));
    if (!candidates.length) throw err;
    return chromium.launch({ executablePath: candidates[0] });
  }
}

const docs = JSON.parse(readFileSync(join(ROOT, "src/data/generated/archive.json"), "utf8"));
const idOf = (driveId) => {
  const d = docs.find((x) => x.driveFileId === driveId);
  assert.ok(d, `fixture document ${driveId} missing`);
  return d.id;
};

/** Records CSP violations and console errors; Drive and Google requests are answered locally (offline). */
async function newPage(browser, base, { userAgent } = {}) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    acceptDownloads: true,
    ...(userAgent ? { userAgent } : {}),
  });
  await context.route(/^https:\/\/(drive|docs|www)\.google\.com\//, (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<p>Drive (stub)</p>" }),
  );
  const page = await context.newPage();
  const problems = [];
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener("securitypolicyviolation", (e) =>
      window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`),
    );
  });
  page.on("console", (m) => {
    if (m.type() === "error" && /Content.Security.Policy|Refused to/i.test(m.text()))
      problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(`page error: ${e.message}`));
  const check = async (label) => {
    const csp = await page.evaluate(() => window.__csp ?? []);
    assert.deepEqual([...csp, ...problems], [], `${label}: CSP violations or errors`);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    assert.ok(overflow <= 0, `${label}: horizontal overflow ${overflow}px`);
    if (SHOTS) {
      await page.waitForTimeout(800); // let scroll-reveal animations finish
      await page.screenshot({ path: join(SHOTS, `${label}.png`), fullPage: false });
    }
    console.log(`  ok  ${label}`);
  };
  return { context, page, check, url: (p) => `${base}${p}` };
}

/** Waits until page n's canvas has real drawing on it (dark text pixels), not just a white box. */
async function waitDrawn(page, n) {
  await page.waitForFunction((num) => {
    const c = document.querySelector(`canvas[data-page="${num}"]`);
    if (!c || !c.width) return false;
    const data = c.getContext("2d").getImageData(0, 0, c.width, Math.min(c.height, 400)).data;
    for (let i = 0; i < data.length; i += 4) if (data[i] < 80 && data[i + 3] > 0) return true;
    return false;
  }, n);
}

async function waitPage(page, n) {
  await page.waitForFunction(
    (want) => document.querySelector('[data-testid="pdf-page"]')?.textContent === String(want),
    n,
  );
}

async function run(base) {
  const browser = await launch();
  try {
    // 1. Archive list: own copy gets Preview (built-in viewer in a dialog); unavailable shows the notice.
    {
      const { page, check, url, context } = await newPage(browser, base);
      const response = await page.goto(url("/archive"));
      // Where the site has a Content-Security-Policy (scripts/lib/csp.mjs), it must really be sent, so "zero
      // violations" below means something.
      const policy = (await response.allHeaders())["content-security-policy"] ?? "";
      if (existsSync(join(ROOT, "scripts/lib/csp.mjs"))) {
        assert.match(policy, /worker-src 'self' blob:/, "page is served without the CSP");
      }
      console.log(`  csp ${policy ? "sent" : "not used on this branch"}`);
      await page
        .getByRole("button", { name: /^Preview Thermal Engineering · November 2021/ })
        .click();
      await page.getByRole("dialog").waitFor();
      await page.waitForSelector('[data-testid="pdf-pages"]');
      assert.equal(await page.textContent('[data-testid="pdf-pages"]'), "3");
      await check("archive-list-preview-dialog");
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "detached" });
      const notice = page.getByTestId("unavailable-notice").first();
      await notice.scrollIntoViewIfNeeded();
      assert.match(await notice.textContent(), /isn't shared properly right now/);
      await check("archive-list");
      await context.close();
    }

    // 2. Document with an own copy: viewer, page navigation, keys, zoom, fit, touch scroll, download.
    {
      const { page, check, url, context } = await newPage(browser, base);
      const workerRequests = [];
      page.on("request", (r) => {
        if (/pdf\.worker|\/pdfjs\/|\/files\//.test(r.url())) workerRequests.push(new URL(r.url()));
      });
      await page.goto(url(`/archive/${idOf(OWN_COPY)}`));
      assert.equal(
        workerRequests.length,
        0,
        "PDF.js or the PDF must not load before the visitor taps",
      );
      await page.getByRole("button", { name: "Load preview" }).click();
      await page.waitForSelector('[data-testid="preview-pdfjs"] [data-testid="pdf-pages"]');
      assert.equal(await page.textContent('[data-testid="pdf-pages"]'), "3");
      await page.waitForFunction(() => {
        const c = document.querySelector('canvas[data-page="1"]');
        return c && c.width > 0;
      });
      // Everything PDF.js fetched came from this site.
      for (const u of workerRequests) assert.equal(u.origin, base, `${u} is not same-origin`);
      assert.ok(
        workerRequests.some((u) => /pdf\.worker/.test(u.pathname)),
        "worker not loaded",
      );

      await waitDrawn(page, 1);
      await page.getByRole("button", { name: "Next page" }).click();
      await waitPage(page, 2);
      await waitDrawn(page, 2);
      await page.getByTestId("pdf-scroll").focus();
      await page.keyboard.press("ArrowRight");
      await waitPage(page, 3);
      await page.keyboard.press("ArrowLeft");
      await waitPage(page, 2);
      await page.keyboard.press("PageUp");
      await waitPage(page, 1);

      const width1 = await page.$eval('canvas[data-page="1"]', (c) => c.clientWidth);
      await page.getByRole("button", { name: "Zoom in" }).click();
      assert.equal(await page.textContent('[data-testid="pdf-zoom"]'), "125%");
      const width2 = await page.$eval('canvas[data-page="1"]', (c) => c.clientWidth);
      assert.ok(width2 > width1, "zoom in did not enlarge the page");
      await page.keyboard.press("-");
      await page.keyboard.press("-");
      assert.equal(await page.textContent('[data-testid="pdf-zoom"]'), "75%");
      await page.getByRole("button", { name: "Fit to width" }).click();
      assert.equal(await page.textContent('[data-testid="pdf-zoom"]'), "100%");
      assert.equal(await page.$eval('canvas[data-page="1"]', (c) => c.clientWidth), width1);
      // Fit width: the page fills the viewer without sideways scrolling.
      const sideways = await page.$eval(
        '[data-testid="pdf-scroll"]',
        (el) => el.scrollWidth - el.clientWidth,
      );
      assert.ok(sideways <= 1, `fit width still scrolls sideways (${sideways}px)`);

      // Touch: two finger swipes up (real touch events) scroll the viewer to a later page, not the page.
      await page.getByTestId("pdf-scroll").evaluate((el) => {
        el.scrollTop = 0;
        el.scrollIntoView({ block: "center" });
      });
      await waitPage(page, 1);
      const windowY = await page.evaluate(() => window.scrollY);
      const box = await page.getByTestId("pdf-scroll").boundingBox();
      const cdp = await context.newCDPSession(page);
      const x = Math.round(box.x + box.width / 2);
      for (let swipe = 0; swipe < 2; swipe++) {
        const touch = (type, y) =>
          cdp.send("Input.dispatchTouchEvent", {
            type,
            touchPoints: type === "touchEnd" ? [] : [{ x, y: Math.round(y) }],
          });
        await touch("touchStart", box.y + box.height * 0.9);
        for (let y = box.y + box.height * 0.9 - 10; y >= box.y + 20; y -= 10) {
          await touch("touchMove", y);
        }
        await touch("touchEnd");
      }
      await page.waitForFunction(
        () => Number(document.querySelector('[data-testid="pdf-page"]')?.textContent) > 1,
      );
      assert.equal(
        await page.evaluate(() => window.scrollY),
        windowY,
        "the page scrolled, not the viewer",
      );
      const shown = Number(await page.textContent('[data-testid="pdf-page"]'));
      await waitDrawn(page, shown);
      await check("document-own-copy-viewer");

      // Download: from this site, with a readable file name.
      const link = page.locator("a[download]").first();
      assert.equal(await link.getAttribute("href"), `/files/${OWN_COPY}.pdf`);
      assert.equal(await link.getAttribute("target"), null);
      const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
      assert.equal(
        download.suggestedFilename(),
        "Thermal Engineering - November 2021 - S5 (2019 scheme).pdf",
      );
      assert.equal(new URL(download.url()).origin, base);

      // Expand opens the same viewer full-screen; Esc closes it.
      await page.getByRole("button", { name: /Expand/ }).click();
      await page.getByRole("dialog").locator('[data-testid="pdf-pages"]').waitFor();
      await check("document-own-copy-fullscreen");
      await page.keyboard.press("Escape");
      await context.close();
    }

    // 3. Own copy fails to load -> Drive's viewer, with a note.
    {
      const { page, check, url, context } = await newPage(browser, base);
      await page.route(/\/files\/.*\.pdf$/, (route) => route.fulfill({ status: 500, body: "" }));
      await page.goto(url(`/archive/${idOf(OWN_COPY)}`));
      await page.getByRole("button", { name: "Load preview" }).click();
      await page.getByTestId("preview-drive").waitFor({ timeout: 20000 });
      assert.match(
        await page.getByTestId("preview-drive").textContent(),
        /couldn't open this file/,
      );
      assert.ok(await page.locator('iframe[src*="drive.google.com/file/d/"]').count());
      await check("document-own-copy-fallback-drive");
      await context.close();
    }

    // 4. Drive-only document: iframe behind the tap, help after 8 s, row always visible.
    {
      const { page, check, url, context } = await newPage(browser, base);
      await page.clock.install();
      await page.goto(url(`/archive/${idOf(DRIVE_ONLY)}`));
      assert.equal(await page.locator("iframe").count(), 0, "iframe loaded before the tap");
      assert.ok(await page.getByRole("link", { name: "Open in Drive" }).first().isVisible());
      await page.getByRole("button", { name: "Load preview" }).click();
      await page.locator('iframe[src*="drive.google.com/file/d/"]').waitFor();
      assert.equal(await page.getByTestId("drive-help").count(), 0);
      await page.clock.runFor(8100);
      await page.getByTestId("drive-help").waitFor();
      const help = await page.getByTestId("drive-help").textContent();
      assert.match(help, /Open it in a new tab/);
      assert.match(help, /CUSAT mail/);
      assert.match(help, /Download it/);
      const dl = page.getByRole("link", { name: /^Download:/ }).first();
      assert.match(await dl.getAttribute("href"), /uc\?export=download&id=/);
      assert.match(await page.textContent("body"), /Make a copy/);
      await check("document-drive-only-help");
      await context.close();
    }

    // 5. In-app browser: one-line tip.
    {
      const { page, check, url, context } = await newPage(browser, base, { userAgent: IN_APP_UA });
      await page.goto(url(`/archive/${idOf(DRIVE_ONLY)}`));
      await page.getByTestId("in-app-tip").waitFor();
      assert.match(await page.getByTestId("in-app-tip").textContent(), /Chrome or Safari/);
      await check("document-in-app-browser");
      await context.close();
    }

    // 6. Unavailable: message + Report + Open in Drive; no preview, no download.
    {
      const { page, check, url, context } = await newPage(browser, base);
      await page.goto(url(`/archive/${idOf(UNAVAILABLE)}`));
      await page.getByTestId("unavailable-notice").first().waitFor();
      assert.equal(await page.getByRole("button", { name: "Load preview" }).count(), 0);
      assert.equal(await page.getByRole("link", { name: /^Download:/ }).count(), 0);
      assert.ok(await page.getByRole("link", { name: "Report it" }).first().isVisible());
      assert.ok(
        await page
          .getByRole("link", { name: /Open in Drive/ })
          .first()
          .isVisible(),
      );
      await check("document-unavailable");
      await context.close();
    }

    // 7. Restricted: Download disabled with the reason; Drive preview and Open in Drive still work.
    {
      const { page, check, url, context } = await newPage(browser, base);
      await page.goto(url(`/archive/${idOf(RESTRICTED)}`));
      const off = page.getByRole("button", { name: /Download/ }).first();
      assert.equal(await off.isDisabled(), true);
      assert.match(await page.textContent("body"), /Downloads turned off by the owner/);
      await page.getByRole("button", { name: "Load preview" }).click();
      await page.getByTestId("preview-drive").waitFor();
      await check("document-restricted");
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

let cleanup = () => {};
let stop = () => {};
try {
  let base = process.env.E2E_BASE_URL?.replace(/\/+$/, "");
  if (!base) {
    cleanup = setUp();
    ({ base, stop } = await startServer());
  }
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  console.log(`archive e2e against ${base}`);
  await run(base);
  console.log("archive e2e: all checks passed");
} catch (err) {
  console.error(`archive e2e FAILED: ${err.stack || err.message}`);
  process.exitCode = 1;
} finally {
  stop();
  cleanup();
}
