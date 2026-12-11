// Unit tests for src/lib/archive-links.ts (Node strips the TypeScript types; the file has type-only imports).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  documentActions,
  downloadFileName,
  driveDownloadUrl,
  drivePreviewUrl,
  driveViewUrl,
  isInAppBrowser,
  nextViewer,
  sanitizeFileName,
  viewerOrder,
  withResourceKey,
} from "../../src/lib/archive-links.ts";

const base = {
  driveFileId: "1M6LYe8EM_TwnN3VSuo2hhMwJmZI2_wta",
  title: "Thermal Engineering · November 2021",
  semester: 5,
  scheme: "2019 scheme",
};
const keyed = { ...base, resourceKey: "0-abc/DEF" };
const local = { ...base, localUrl: `/files/${base.driveFileId}.pdf` };

test("URL builders: Drive preview, view and download, with the resource key when the file has one", () => {
  assert.equal(
    drivePreviewUrl(base),
    `https://drive.google.com/file/d/${base.driveFileId}/preview`,
  );
  assert.equal(
    drivePreviewUrl(keyed),
    `https://drive.google.com/file/d/${base.driveFileId}/preview?resourcekey=0-abc%2FDEF`,
  );
  assert.equal(
    driveViewUrl(keyed),
    `https://drive.google.com/file/d/${base.driveFileId}/view?resourcekey=0-abc%2FDEF`,
  );
  assert.equal(
    driveDownloadUrl(keyed),
    `https://drive.google.com/uc?export=download&id=${base.driveFileId}&resourcekey=0-abc%2FDEF`,
  );
  assert.equal(
    driveDownloadUrl(base),
    `https://drive.google.com/uc?export=download&id=${base.driveFileId}`,
  );
});

test("URL builders: an overridden Drive link keeps its own resource key and is not given a second one", () => {
  const override = "https://drive.google.com/file/d/X/view?usp=sharing";
  assert.equal(
    driveViewUrl({ ...keyed, driveViewUrl: override }),
    `${override}&resourcekey=0-abc%2FDEF`,
  );
  const already = "https://drive.google.com/file/d/X/view?resourcekey=old";
  assert.equal(driveViewUrl({ ...keyed, driveViewUrl: already }), already);
  assert.equal(withResourceKey("https://x/y", {}), "https://x/y");
});

test("file name: readable, built from the title, with semester and scheme", () => {
  assert.equal(
    downloadFileName(base),
    "Thermal Engineering - November 2021 - S5 (2019 scheme).pdf",
  );
  // Semester and scheme already in the title are not repeated.
  assert.equal(
    downloadFileName({
      title: "S3 · 1st internal · 2025 scheme",
      semester: 3,
      scheme: "2025 scheme",
    }),
    "S3 - 1st internal - 2025 scheme.pdf",
  );
  assert.equal(
    downloadFileName({ title: "GATE 2024 · Mechanical Engineering", semester: "GATE", scheme: "" }),
    "GATE 2024 - Mechanical Engineering.pdf",
  );
});

test("file name sanitiser: no path, reserved or control characters, no leading dots, bounded length", () => {
  assert.equal(sanitizeFileName('../..\\etc/pass:wd*?"<>|'), "etc pass wd");
  assert.equal(sanitizeFileName("a\u0000b\nc\u007f"), "a b c");
  assert.equal(sanitizeFileName("...hidden"), "hidden");
  assert.equal(sanitizeFileName("   "), "MESAC paper");
  assert.equal(sanitizeFileName(""), "MESAC paper");
  assert.ok(sanitizeFileName("x".repeat(500)).length <= 120);
  assert.equal(downloadFileName({ title: "", semester: "", scheme: "" }), "MESAC paper.pdf");
  assert.equal(
    downloadFileName({ title: "Heat / Mass · <May> 2020", semester: 7, scheme: "" }),
    "Heat Mass - May 2020 - S7.pdf",
  );
});

test("in-app browser detection: Instagram, Facebook, WhatsApp, LINE, Snapchat; not Chrome or Safari", () => {
  const yes = [
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 300.0.0.0",
    "Mozilla/5.0 (Linux; Android 14; Pixel 7 Build/UP1A; wv) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/440.0.0.0;]",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) Mobile/15E148 [FBAN/FBIOS;FBAV/400.0]",
    "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/119 Mobile Safari/537.36 WhatsApp/2.23",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 Safari Line/13.0.0",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 Snapchat/12.50",
  ];
  const no = [
    "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (X11; Linux x86_64; rv:120.0) Gecko/20100101 Firefox/120.0",
    "",
  ];
  for (const ua of yes) assert.equal(isInAppBrowser(ua), true, ua);
  for (const ua of no) assert.equal(isInAppBrowser(ua), false, ua);
  assert.equal(isInAppBrowser(undefined), false);
});

test("fallback order: own copy (PDF.js) -> Drive viewer -> plain link; Drive-only skips PDF.js", () => {
  assert.deepEqual(viewerOrder(local), ["pdfjs", "drive", "link"]);
  assert.deepEqual(viewerOrder(base), ["drive", "link"]);
  assert.equal(nextViewer(local, "pdfjs"), "drive");
  assert.equal(nextViewer(local, "drive"), "link");
  assert.equal(nextViewer(local, "link"), null);
  assert.equal(nextViewer(base, "pdfjs"), null);
  assert.deepEqual(viewerOrder({ ...local, unavailable: true }), []);
});

test("document actions: own copy, Drive-only, restricted, unavailable", () => {
  const a = documentActions(local);
  assert.equal(a.state, "ok");
  assert.deepEqual(a.download, {
    kind: "local",
    href: local.localUrl,
    fileName: "Thermal Engineering - November 2021 - S5 (2019 scheme).pdf",
  });
  assert.equal(a.openUrl, local.localUrl);

  const d = documentActions(keyed);
  assert.equal(d.download.kind, "drive");
  assert.match(d.download.href, /uc\?export=download.*resourcekey=/);
  assert.equal(d.preview, true);

  // The owner's restriction wins over a local copy (none should exist, but never offer one).
  const r = documentActions({ ...local, downloadRestricted: true });
  assert.equal(r.state, "restricted");
  assert.deepEqual(r.download, { kind: "restricted" });
  assert.equal(r.preview, true);
  assert.match(r.driveUrl, /\/view$/);

  const u = documentActions({ ...local, unavailable: true });
  assert.equal(u.state, "unavailable");
  assert.equal(u.preview, false);
  assert.deepEqual(u.download, { kind: "none" });
  assert.match(u.driveUrl, /drive\.google\.com\/file\/d\//);
});
