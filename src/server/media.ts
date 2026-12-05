/**
 * Photos uploaded in the dashboard. The browser shrinks them to WebP (max 600 px; the home page background
 * max 1600 px) before upload; the server still checks the real file type from its first bytes, the size,
 * and stores it in R2 under a random name. Public pages load them from /media/<name>.
 *
 * Size limits: 300 KB for every photo, except the home page background (`hero_image`), which may be 400 KB.
 * An upload says which it is for (?profile=hero); the limit is checked again when the photo is saved into
 * a field, so a 400 KB "hero" upload cannot end up as a team photo.
 */
import { MEDIA_PATH } from "../../scripts/lib/validate.mjs";
import { newId, photoReferences } from "./db.ts";
import type { AdminEnv, D1Database, R2Bucket } from "./env.ts";

export const MAX_UPLOAD_BYTES = 300 * 1024;
export const MAX_HERO_UPLOAD_BYTES = 400 * 1024;

export type UploadProfile = "photo" | "hero";
export const uploadLimit = (profile: UploadProfile) =>
  profile === "hero" ? MAX_HERO_UPLOAD_BYTES : MAX_UPLOAD_BYTES;
const kb = (bytes: number) => `${Math.round(bytes / 1024)} KB`;

const TYPES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
} as const;
export type ImageType = keyof typeof TYPES;

/** The image type from the file's magic bytes, or null. The declared Content-Type is not trusted. */
export function sniffImage(b: Uint8Array): ImageType | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length >= 8 && png.every((v, i) => b[i] === v)) return "image/png";
  const ascii = (from: number, to: number) => String.fromCharCode(...b.slice(from, to));
  if (b.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return null;
}

const EXT_TYPE: Record<string, ImageType> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

/** "/media/<32 hex>.webp" -> "<32 hex>.webp", anything else -> null. */
export function mediaKey(path: string): string | null {
  return MEDIA_PATH.test(path) ? path.slice("/media/".length) : null;
}

export function hasMedia(env: AdminEnv): env is AdminEnv & { MEDIA: R2Bucket } {
  const m = env.MEDIA as R2Bucket | undefined;
  return Boolean(m && typeof m.put === "function");
}

export type UploadResult =
  { ok: true; path: string } | { ok: false; status: number; error: string };

export async function storeUpload(
  env: AdminEnv,
  declaredType: string,
  bytes: Uint8Array,
  profile: UploadProfile = "photo",
): Promise<UploadResult> {
  if (!hasMedia(env))
    return { ok: false, status: 503, error: "Photo storage (R2) is not set up on this site yet." };
  const declared = declaredType.split(";")[0].trim().toLowerCase();
  if (!(declared in TYPES))
    return { ok: false, status: 415, error: "Only JPEG, PNG or WebP images." };
  if (bytes.byteLength === 0) return { ok: false, status: 400, error: "The file is empty." };
  const limit = uploadLimit(profile);
  if (bytes.byteLength > limit)
    return { ok: false, status: 413, error: `The photo is larger than ${kb(limit)}.` };
  const sniffed = sniffImage(bytes);
  if (!sniffed || sniffed !== declared)
    return { ok: false, status: 415, error: "The file is not a JPEG, PNG or WebP image." };
  const key = `${newId()}.${TYPES[sniffed]}`;
  await env.MEDIA.put(key, bytes, { httpMetadata: { contentType: sniffed } });
  return { ok: true, path: `/media/${key}` };
}

/** Browsers and Cloudflare keep a photo for at most an hour (a removed person's photo disappears quickly). */
export const MEDIA_MAX_AGE = 3600;

/** The Worker's edge cache (Cache API). Missing outside Cloudflare (local tests inject one). */
interface EdgeCache {
  match(request: Request | string): Promise<Response | undefined>;
  put(request: Request | string, response: Response): Promise<void>;
  delete(request: Request | string): Promise<boolean>;
}
function edgeCache(): EdgeCache | null {
  return (globalThis as { caches?: { default?: EdgeCache } }).caches?.default ?? null;
}
/** One cache entry per photo, whatever query string or headers the request had. */
const cacheUrl = (origin: string, key: string) => `${origin}/media/${key}`;

/** GET /media/<key>: from the edge cache when possible, otherwise from R2 (then cached). */
export async function serveMedia(request: Request, env: AdminEnv): Promise<Response> {
  const url = new URL(request.url);
  const key = mediaKey(url.pathname);
  const missing = () =>
    new Response("Not found", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  if (!key || !hasMedia(env)) return missing();
  if (request.method !== "GET" && request.method !== "HEAD")
    return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  const cache = edgeCache();
  const cacheKey = cacheUrl(url.origin, key);
  const hit = cache ? await cache.match(cacheKey) : undefined;
  if (hit) return request.method === "HEAD" ? new Response(null, hit) : hit;
  const object = await env.MEDIA.get(key);
  if (!object) return missing();
  const response = new Response(object.body, {
    headers: {
      "content-type": EXT_TYPE[key.split(".")[1]],
      "cache-control": `public, max-age=${MEDIA_MAX_AGE}`,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "cross-origin-resource-policy": "same-origin",
    },
  });
  if (cache) {
    try {
      await cache.put(cacheKey, response.clone());
    } catch {
      /* caching is best effort */
    }
  }
  return request.method === "HEAD" ? new Response(null, response) : response;
}

/**
 * Removes photos from R2 and from this data center's edge cache. (Other data centers drop their copy
 * within MEDIA_MAX_AGE.)
 */
export async function removeMedia(
  env: AdminEnv & { MEDIA: R2Bucket },
  keys: string[],
  origin: string,
) {
  if (!keys.length) return;
  await env.MEDIA.delete(keys.length === 1 ? keys[0] : keys);
  const cache = edgeCache();
  if (cache)
    await Promise.all(keys.map((k) => cache.delete(cacheUrl(origin, k)).catch(() => false)));
}

/** Deletes an uploaded photo from R2 once no row uses it any more. Other kinds of links are left alone. */
export async function deletePhotoIfUnused(
  env: AdminEnv & { DB: D1Database },
  path: unknown,
  origin: string,
) {
  if (typeof path !== "string") return;
  const key = mediaKey(path);
  if (!key || !hasMedia(env)) return;
  if ((await photoReferences(env.DB, path)) === 0) await removeMedia(env, [key], origin);
}

/**
 * "" when an uploaded photo (/media/...) is within `maxBytes`, or a message. Links that are not uploads
 * (https, Drive, people/...) and a site without R2 are not checked here.
 */
export async function photoSizeProblem(
  env: AdminEnv,
  path: unknown,
  maxBytes: number,
): Promise<string> {
  if (typeof path !== "string") return "";
  const key = mediaKey(path);
  if (!key || !hasMedia(env)) return "";
  const object = await env.MEDIA.head(key);
  if (!object) return "is not an uploaded photo on this site";
  return object.size > maxBytes ? `is larger than ${kb(maxBytes)}: upload it again here` : "";
}
