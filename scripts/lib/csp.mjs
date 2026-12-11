// The site's Content-Security-Policy, defined once. Used by src/server/headers.ts (pages, with a per-request
// nonce for TanStack Start's own inline scripts) and by scripts/csp.mjs, which writes the static-file copy
// into public/_headers and the theme-script hash into src/data/generated/csp.json.
// Tested in scripts/tests/csp.test.mjs.

/** Directive -> sources. script-src gets the theme-script hash (and a nonce on pages) added. */
export const CSP_DIRECTIVES = {
  "default-src": ["'self'"],
  "script-src": ["'self'", "https://challenges.cloudflare.com"],
  // Drive previews (archive), the Google Map (contact page), Turnstile (alumni form).
  "frame-src": [
    "https://drive.google.com",
    "https://www.google.com",
    "https://challenges.cloudflare.com",
  ],
  // blob: for images the PDF viewer may create while drawing a page.
  "img-src": ["'self'", "data:", "blob:", "https:"],
  "style-src": ["'self'", "'unsafe-inline'"],
  "font-src": ["'self'"],
  // The PDF viewer fetches /files/*.pdf, its fonts and decoders from this site only.
  "connect-src": ["'self'"],
  // PDF.js runs its worker from /assets (same origin); blob: is PDF.js's fallback way to start it.
  "worker-src": ["'self'", "blob:"],
  "frame-ancestors": ["'self'"],
  "base-uri": ["'self'"],
  "form-action": ["'self'"],
  "object-src": ["'none'"],
};

/**
 * The policy text. `themeHash` is "sha256-<base64>"; `nonce` (pages only) lets the framework's inline
 * hydration scripts run; `withScriptSrc: false` leaves script-src out (fallback if nonces cannot be used).
 */
export function buildCsp({ themeHash, nonce, withScriptSrc = true } = {}) {
  return Object.entries(CSP_DIRECTIVES)
    .filter(([name]) => withScriptSrc || name !== "script-src")
    .map(([name, sources]) => {
      const extra =
        name === "script-src"
          ? [...(themeHash ? [`'${themeHash}'`] : []), ...(nonce ? [`'nonce-${nonce}'`] : [])]
          : [];
      return `${name} ${[...sources, ...extra].join(" ")}`;
    })
    .join("; ");
}

/** HSTS for https requests only (no preload, no subdomains: the owners may not control them). */
export const HSTS = "max-age=15552000";
