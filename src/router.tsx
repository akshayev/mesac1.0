import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";
import { routeTree } from "./routeTree.gen";

/**
 * The per-request CSP nonce that src/server.ts generates (and puts in this header after removing any sent by
 * the browser). TanStack Start adds it to the inline scripts it writes while rendering a page. Client: none.
 */
const cspNonce = createIsomorphicFn()
  .server(() => getRequestHeader("x-mesac-csp-nonce") || undefined)
  .client(() => undefined);

export const getRouter = () => {
  const queryClient = new QueryClient();

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    // Page data (team, settings, ...) is reused for 60 s while navigating, like the server's cache.
    defaultStaleTime: 60_000,
    defaultPreloadStaleTime: 60_000,
    ssr: { nonce: cspNonce() },
  });

  return router;
};
