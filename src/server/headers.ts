/**
 * Security headers for every response the Worker makes (pages, admin API, server functions). Static files get
 * theirs from public/_headers. The Content-Security-Policy comes from the single definition in
 * scripts/lib/csp.mjs; pages add a fresh nonce per request so TanStack Start's own inline scripts can run.
 * Emergency switch: the Worker variable CSP_MODE=off drops the CSP header (nothing else).
 */
import { buildCsp, HSTS } from "../../scripts/lib/csp.mjs";
import csp from "../data/generated/csp.json" with { type: "json" };

/** Internal request header carrying the nonce to the router (always overwritten, never trusted from outside). */
export const NONCE_HEADER = "x-mesac-csp-nonce";

const BASE: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "x-frame-options": "SAMEORIGIN",
};

export function newNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

/** The request the app sees: same request, with our nonce header set (any incoming one is replaced). */
export function withNonce(request: Request, nonce: string): Request {
  const headers = new Headers(request.headers);
  headers.set(NONCE_HEADER, nonce);
  return new Request(request, { headers });
}

export interface HeaderOptions {
  nonce?: string;
  https: boolean;
  cspOff: boolean;
}

/** Adds the security headers a response does not set itself (e.g. /media keeps its own stricter CSP). */
export function withSecurityHeaders(response: Response, opts: HeaderOptions): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(BASE))
    if (!headers.has(name)) headers.set(name, value);
  if (!opts.cspOff && !headers.has("content-security-policy"))
    headers.set(
      "content-security-policy",
      buildCsp({ themeHash: csp.themeScriptHash, nonce: opts.nonce }),
    );
  if (opts.https) headers.set("strict-transport-security", HSTS);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
