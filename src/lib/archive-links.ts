/**
 * Links and decisions for one archive document: which preview to try, what Download does, the file name a
 * download gets, and whether the visitor is inside an app's built-in browser.
 *
 * Pure functions with type-only imports, so the Node tests (scripts/tests/archive-links.test.mjs) import this
 * file directly.
 */
import type { ArchiveDocument } from "@/types";

type Doc = Pick<
  ArchiveDocument,
  | "driveFileId"
  | "resourceKey"
  | "driveViewUrl"
  | "localUrl"
  | "downloadRestricted"
  | "unavailable"
  | "title"
  | "semester"
  | "scheme"
>;

/** Adds Drive's `resourcekey` (older link-shared files need it) unless the URL already has one. */
export function withResourceKey(url: string, doc: Pick<Doc, "resourceKey">): string {
  if (!doc.resourceKey || /[?&]resourcekey=/.test(url)) return url;
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}resourcekey=${encodeURIComponent(doc.resourceKey)}`;
}

/** Drive's embeddable viewer (loaded only after the visitor taps). */
export function drivePreviewUrl(doc: Doc): string {
  return withResourceKey(`https://drive.google.com/file/d/${doc.driveFileId}/preview`, doc);
}

/** The file's page in Drive (an override from archive-overrides.json wins, still with its resource key). */
export function driveViewUrl(doc: Doc): string {
  return withResourceKey(
    doc.driveViewUrl || `https://drive.google.com/file/d/${doc.driveFileId}/view`,
    doc,
  );
}

/** Drive's direct download. Used only when the site has no copy of its own. */
export function driveDownloadUrl(doc: Doc): string {
  return withResourceKey(`https://drive.google.com/uc?export=download&id=${doc.driveFileId}`, doc);
}

const MAX_NAME = 120;

/** Turns any text into a safe file name: no path or reserved characters, no control characters. */
export function sanitizeFileName(name: string, fallback = "MESAC paper"): string {
  const cleaned = String(name ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[/\\:*?"<>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\s-]+/, "")
    .replace(/[.\s]+$/, "");
  const cut = cleaned.length > MAX_NAME ? cleaned.slice(0, MAX_NAME).trim() : cleaned;
  return cut || fallback;
}

/**
 * The name a downloaded PDF gets, built from the title, e.g.
 * "Thermal Engineering - November 2021 - S5 (2019 scheme).pdf".
 */
export function downloadFileName(doc: Pick<Doc, "title" | "semester" | "scheme">): string {
  const parts = String(doc.title ?? "")
    .split("·")
    .map((p) => p.trim())
    .filter(Boolean);
  const lower = parts.join(" ").toLowerCase();
  const sem = typeof doc.semester === "number" ? `S${doc.semester}` : "";
  if (sem && !lower.split(/\s+/).includes(sem.toLowerCase())) parts.push(sem);
  let name = parts.join(" - ");
  const scheme = String(doc.scheme ?? "").trim();
  if (scheme && !lower.includes(scheme.toLowerCase())) name += ` (${scheme})`;
  return `${sanitizeFileName(name)}.pdf`;
}

/** Instagram, Facebook/Messenger, WhatsApp, LINE and Snapchat open links in their own limited browsers. */
const IN_APP = /Instagram|FBAN|FBAV|FB_IAB|FBIOS|WhatsApp|\bLine\/|Snapchat/i;

export function isInAppBrowser(userAgent: string | undefined | null): boolean {
  return IN_APP.test(String(userAgent ?? ""));
}

export type ViewerKind = "pdfjs" | "drive" | "link";

/**
 * Preview methods to try, in order. The site's own copy (PDF.js) first, then Drive's viewer, then a plain
 * link. A file Drive cannot serve gets no preview at all.
 */
export function viewerOrder(doc: Doc): ViewerKind[] {
  if (doc.unavailable) return [];
  return doc.localUrl ? ["pdfjs", "drive", "link"] : ["drive", "link"];
}

/** The method after `current`, or null when everything has been tried. */
export function nextViewer(doc: Doc, current: ViewerKind): ViewerKind | null {
  const order = viewerOrder(doc);
  const i = order.indexOf(current);
  return i >= 0 && i + 1 < order.length ? order[i + 1] : null;
}

export type DownloadAction =
  | { kind: "local"; href: string; fileName: string }
  | { kind: "drive"; href: string }
  | { kind: "restricted" }
  | { kind: "none" };

export interface DocumentActions {
  /** "ok", "restricted" (owner turned off downloads) or "unavailable" (Drive refuses the file). */
  state: "ok" | "restricted" | "unavailable";
  preview: boolean;
  download: DownloadAction;
  /** Open in Drive is always offered: it is the one next step that works in every state. */
  driveUrl: string;
  /** The PDF itself for a plain "Open PDF" link (own copy if there is one). */
  openUrl: string;
}

/** Which buttons a document shows. Nothing is shown that cannot work. */
export function documentActions(doc: Doc): DocumentActions {
  const driveUrl = driveViewUrl(doc);
  if (doc.unavailable) {
    return {
      state: "unavailable",
      preview: false,
      download: { kind: "none" },
      driveUrl,
      openUrl: driveUrl,
    };
  }
  if (doc.downloadRestricted) {
    return {
      state: "restricted",
      preview: true,
      download: { kind: "restricted" },
      driveUrl,
      openUrl: driveUrl,
    };
  }
  if (doc.localUrl) {
    return {
      state: "ok",
      preview: true,
      download: { kind: "local", href: doc.localUrl, fileName: downloadFileName(doc) },
      driveUrl,
      openUrl: doc.localUrl,
    };
  }
  return {
    state: "ok",
    preview: true,
    download: { kind: "drive", href: driveDownloadUrl(doc) },
    driveUrl,
    openUrl: driveUrl,
  };
}
