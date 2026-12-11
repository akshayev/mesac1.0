// Can students actually open each visible file? Used by scripts/drive-index.mjs after the mirror step.
// Tested in scripts/tests/drive-health.test.mjs and scripts/tests/realpath.test.mjs.
//
// A file is marked `unavailable` (no Preview/Download on the site, "isn't shared properly" message instead)
// ONLY when Drive answers 404, `notFound` or `insufficientFilePermissions`: that is a sharing problem the
// owner must fix. Quota, rate-limit and 5xx errors are temporary and never mark a file.
//
// Deploy thresholds (DEPLOY=1 only; otherwise the same conditions just warn):
//   - more than 25% of visible files are unavailable                    -> fail
//   - zero visible files are reachable (downloaded, cached or probed OK) -> fail

/** Share of visible files that may be unavailable before a deploy fails. */
export const MAX_UNAVAILABLE_SHARE = 0.25;

const UNAVAILABLE_REASONS = new Set(["notFound", "insufficientFilePermissions"]);

/**
 * Turns an HTTP status and Drive error reason into a plain-language problem.
 * Returns { unavailable, kind, label }.
 */
export function classifyAccess(status, reason = "") {
  const s = Number(status) || 0;
  if (s === 404 || UNAVAILABLE_REASONS.has(reason)) {
    return { unavailable: true, kind: "not_shared", label: "not shared publicly" };
  }
  if (reason === "cannotDownloadFile" || reason === "cannotCopyFile") {
    return { unavailable: false, kind: "restricted", label: "download restricted by owner" };
  }
  if (reason === "downloadQuotaExceeded" || reason === "quotaExceeded") {
    return { unavailable: false, kind: "quota", label: "quota exceeded, retry tomorrow" };
  }
  if (
    s === 429 ||
    s >= 500 ||
    /rateLimitExceeded|userRateLimitExceeded|backendError/.test(reason)
  ) {
    return { unavailable: false, kind: "temporary", label: "Drive was busy, retry later" };
  }
  if (s === 400 || s === 401 || /keyInvalid|authError/.test(reason)) {
    return { unavailable: false, kind: "auth", label: "Drive refused the API key" };
  }
  if (s === 0)
    return { unavailable: false, kind: "temporary", label: "network error, retry later" };
  return { unavailable: false, kind: "other", label: `Drive refused the download (HTTP ${s})` };
}

/**
 * The deploy decision. `visible` = published documents, `unavailable` = marked unavailable,
 * `reachable` = downloaded, cached or probed OK this run.
 * Returns { problem: string | null, share } where problem is the message to fail (DEPLOY) or warn with.
 */
export function evaluateHealth(
  { visible, unavailable, reachable },
  reportPath = "data/drive-report.md",
) {
  const share = visible > 0 ? unavailable / visible : 0;
  if (visible > 0 && reachable === 0) {
    return {
      share,
      problem: `none of the ${visible} visible files could be reached in Drive. See ${reportPath}.`,
    };
  }
  if (share > MAX_UNAVAILABLE_SHARE) {
    const pct = Math.round(share * 100);
    return {
      share,
      problem: `${unavailable} of ${visible} visible files (${pct}%) are not shared properly (limit ${MAX_UNAVAILABLE_SHARE * 100}%). See ${reportPath}.`,
    };
  }
  return { share, problem: null };
}
