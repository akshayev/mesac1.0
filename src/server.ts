import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { getEnv } from "./server/env";
import { isAdminPath, withAdminHeaders } from "./server/http";
import { handleServerRoute } from "./server/routes";
import { newNonce, withNonce, withSecurityHeaders } from "./server/headers";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    const url = new URL(request.url);
    const workerEnv = getEnv(request);
    const nonce = newNonce();
    const headerOpts = {
      nonce,
      https: url.protocol === "https:",
      // Emergency switch (Worker variable): drops only the Content-Security-Policy header.
      cspOff:
        String(workerEnv.CSP_MODE ?? "")
          .trim()
          .toLowerCase() === "off",
    };
    try {
      // /admin/api/*, /media/* and the alumni form endpoint are answered here (src/server/routes.ts).
      const own = await handleServerRoute(request, workerEnv);
      if (own) return withSecurityHeaders(own, headerOpts);

      const handler = await getServerEntry();
      const response = await normalizeCatastrophicSsrResponse(
        // The router reads the nonce from this header and puts it on the framework's inline scripts.
        await handler.fetch(withNonce(request, nonce), env, ctx),
      );
      // Dashboard pages (and their 404 when the dashboard is off): never cached, indexed or framed.
      const isAdmin = isAdminPath(url.pathname);
      return withSecurityHeaders(isAdmin ? withAdminHeaders(response) : response, headerOpts);
    } catch (error) {
      console.error(error);
      return withSecurityHeaders(
        new Response(renderErrorPage(), {
          status: 500,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
        headerOpts,
      );
    }
  },
};
