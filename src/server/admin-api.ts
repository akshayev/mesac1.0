/**
 * /admin/api: the JSON API behind the dashboard. Every request is authenticated (auth.ts); every change is
 * CSRF-checked, size-limited, validated and written to the activity log (field names only).
 *
 *   GET    /admin/api/me
 *   GET    /admin/api/content/<entity>             list (including hidden rows)
 *   POST   /admin/api/content/<entity>             create
 *   PUT    /admin/api/content/<entity>/<id>        update (fields not sent keep their value)
 *   DELETE /admin/api/content/<entity>/<id>        delete (alumni: admin role only)
 *   POST   /admin/api/content/<entity>/<id>/move   { "direction": "up" | "down" }
 *   GET    /admin/api/settings | PUT /admin/api/settings
 *   GET    /admin/api/admins | POST /admin/api/admins | PUT, DELETE /admin/api/admins/<id>   (admin role only)
 *   GET    /admin/api/audit?before=<iso time>
 *   POST   /admin/api/upload[?profile=hero]        raw image bytes, Content-Type image/jpeg|png|webp
 *                                                   (300 KB; 400 KB with profile=hero, for hero_image only)
 */
import { ENTITIES, isEntityName, type EntityName } from "../shared/entities.ts";
import { authenticate, hasRole, type AdminUser, type VerifyDeps } from "./auth.ts";
import type { SubmitDeps } from "./submissions.ts";
import { devCleanupMinAgeMs } from "./dev-bypass.ts";
import { deleteUnused, findUnused, MIN_AGE_MS } from "./media-cleanup.ts";
import { refreshConfig, refreshPapers, type RefreshDeps } from "./refresh.ts";
import * as db from "./db.ts";
import type { AdminEnv, D1Database } from "./env.ts";
import {
  csrfProblem,
  errorCode,
  HttpError,
  json,
  notFound,
  readJson,
  readLimited,
} from "./http.ts";
import {
  deletePhotoIfUnused,
  hasMedia,
  MAX_HERO_UPLOAD_BYTES,
  MAX_UPLOAD_BYTES,
  photoSizeProblem,
  storeUpload,
  uploadLimit,
} from "./media.ts";
import { PHOTO_SETTING_KEYS } from "./sql.ts";
import { invalidatePublicCache } from "./public-data.ts";
import {
  approveSubmission,
  listSubmissions,
  purgeSubmissions,
  queueStatus,
  rejectSubmission,
  submissionsEnabled,
  updateSubmission,
} from "./submissions.ts";

const JSON_LIMIT = 32 * 1024;
const JSON_LIMIT_LONG = 64 * 1024; // achievements and settings (long texts)
const ID = /^[0-9a-f]{32}$/;

type Env = AdminEnv & { DB: D1Database };

/** The entity's photo field, or "" when it has none (programs). */
const photoField = (entity: EntityName) => ENTITIES[entity].photoField ?? "";

/** Body field -> size problem, for an uploaded photo that is over the 300 KB limit (see media.ts). */
async function contentPhotoProblem(env: Env, entity: EntityName, body: unknown) {
  const field = photoField(entity);
  if (!field || !body || typeof body !== "object") return null;
  const problem = await photoSizeProblem(
    env,
    (body as Record<string, unknown>)[field],
    MAX_UPLOAD_BYTES,
  );
  return problem
    ? {
        [field]: `${ENTITIES[entity].fields.find((f) => f.name === field)?.label ?? field} ${problem}.`,
      }
    : null;
}

/** The same check for the photo settings: hero_image may be 400 KB, patron_photo 300 KB. */
async function settingsPhotoProblem(env: Env, body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const errs: Record<string, string> = {};
  for (const key of PHOTO_SETTING_KEYS) {
    const max = key === "hero_image" ? MAX_HERO_UPLOAD_BYTES : MAX_UPLOAD_BYTES;
    const problem = await photoSizeProblem(env, (body as Record<string, unknown>)[key], max);
    if (problem) errs[key] = problem;
  }
  return Object.keys(errs).length ? errs : null;
}

const errors = (status: number, errs: Record<string, string>) => json({ errors: errs }, status);
const forbidden = () => json({ error: "Your role cannot do this." }, 403);

export async function handleAdminApi(
  request: Request,
  env: Env,
  deps: VerifyDeps & SubmitDeps & RefreshDeps = {},
): Promise<Response> {
  const auth = await authenticate(request, env, deps);
  if (!auth.ok) return auth.status === 404 ? notFound() : json({ error: auth.reason }, auth.status);
  const user = auth.user;

  const method = request.method.toUpperCase();
  const changing = method !== "GET" && method !== "HEAD";
  if (changing) {
    const problem = csrfProblem(request);
    if (problem) return json({ error: `Refused: ${problem}.` }, 403);
  }

  const url = new URL(request.url);
  const parts = url.pathname
    .replace(/^\/admin\/api\/?/, "")
    .split("/")
    .filter(Boolean);
  try {
    return (await route(request, env, user, method, parts, url, deps)) ?? notFound();
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message }, err.status);
    console.error("admin api error", errorCode(err));
    return json({ error: "Something went wrong. Nothing was changed." }, 500);
  }
}

async function route(
  request: Request,
  env: Env,
  user: AdminUser,
  method: string,
  parts: string[],
  url: URL,
  deps: SubmitDeps & RefreshDeps = {},
): Promise<Response | null> {
  const [section, a, b, c] = parts;
  const audit = (entry: Omit<Parameters<typeof db.writeAudit>[1], "actor">) =>
    db.writeAudit(env.DB, { actor: user.email, ...entry });

  if (section === "me" && !a && method === "GET") {
    const now = deps.nowMs?.() ?? Date.now();
    const formOn = submissionsEnabled(env);
    if (formOn) await purgeSubmissions(env.DB, now);
    return json({
      email: user.email,
      role: user.role,
      uploads: hasMedia(env),
      submissions: formOn,
      submissionQueue: formOn ? await queueStatus(env.DB, now) : null,
      refresh: refreshConfig(env),
    });
  }

  if (section === "content" && isEntityName(a)) {
    const entity = a;
    const def = ENTITIES[entity];
    const limit = entity === "achievements" ? JSON_LIMIT_LONG : JSON_LIMIT;
    if (!b) {
      if (method === "GET") return json({ items: await db.listContent(env.DB, entity) });
      if (method === "POST") {
        const body = await readJson(request, limit);
        const tooBig = await contentPhotoProblem(env, entity, body);
        if (tooBig) return errors(400, tooBig);
        const r = await db.createContent(env.DB, entity, body, user.email);
        if (!r.ok) return errors(r.status, r.errors);
        await audit({
          action: "create",
          entity,
          entityId: r.item.id,
          label: String(r.item[def.labelField] ?? ""),
          fields: r.changed,
        });
        invalidatePublicCache();
        return json({ item: r.item }, 201);
      }
      return null;
    }
    if (!ID.test(b)) return null;
    if (c === "move" && method === "POST") {
      const body = (await readJson(request, 1024)) as { direction?: unknown };
      if (body?.direction !== "up" && body?.direction !== "down")
        return errors(400, { direction: "must be up or down" });
      const moved = await db.moveContent(env.DB, entity, b, body.direction);
      if (moved === null) return notFound();
      if (moved) {
        const item = await db.getContent(env.DB, entity, b);
        await audit({
          action: "move",
          entity,
          entityId: b,
          label: String(item?.[def.labelField] ?? ""),
          fields: ["order"],
        });
        invalidatePublicCache();
      }
      return json({ moved });
    }
    if (c) return null;
    if (method === "PUT") {
      const body = await readJson(request, limit);
      const tooBig = await contentPhotoProblem(env, entity, body);
      if (tooBig) return errors(400, tooBig);
      const r = await db.updateContent(env.DB, entity, b, body, user.email);
      if (!r.ok) return errors(r.status, r.errors);
      if (r.changed.length) {
        const onlyVisibility = r.changed.length === 1 && r.changed[0] === "visible";
        const action = onlyVisibility ? (r.item.visible ? "show" : "hide") : "update";
        await audit({
          action,
          entity,
          entityId: b,
          label: String(r.item[def.labelField] ?? ""),
          fields: r.changed,
        });
        invalidatePublicCache();
        const field = photoField(entity);
        if (field && r.previous && r.previous[field] !== r.item[field])
          await deletePhotoIfUnused(env, r.previous[field], url.origin);
      }
      return json({ item: r.item });
    }
    if (method === "DELETE") {
      if (entity === "alumni" && !hasRole(user, "admin")) return forbidden();
      const removed = await db.deleteContent(env.DB, entity, b);
      if (!removed) return notFound();
      await audit({
        action: "delete",
        entity,
        entityId: b,
        label: String(removed[def.labelField] ?? ""),
        fields: [],
      });
      invalidatePublicCache();
      const field = photoField(entity);
      if (field) await deletePhotoIfUnused(env, removed[field], url.origin);
      return json({ deleted: true });
    }
    return null;
  }

  if (section === "settings" && !a) {
    if (method === "GET") return json({ values: await db.readSettings(env.DB) });
    if (method === "PUT") {
      const body = await readJson(request, JSON_LIMIT_LONG);
      const tooBig = await settingsPhotoProblem(env, body);
      if (tooBig) return errors(400, tooBig);
      const r = await db.saveSettings(env.DB, body, user.email, user.role);
      if (!r.ok) return errors(r.status, r.errors);
      if (r.changed.length) {
        await audit({
          action: "update",
          entity: "settings",
          label: r.changed.join(", "),
          fields: r.changed,
        });
        invalidatePublicCache();
        for (const key of PHOTO_SETTING_KEYS)
          if (r.changed.includes(key)) await deletePhotoIfUnused(env, r.previous[key], url.origin);
      }
      return json({ values: await db.readSettings(env.DB), changed: r.changed });
    }
    return null;
  }

  if (section === "admins") {
    if (!hasRole(user, "admin")) return forbidden();
    if (!a) {
      if (method === "GET") return json({ admins: await db.listAdmins(env.DB) });
      if (method === "POST") {
        const r = await db.createAdmin(env.DB, await readJson(request, 1024), user.email);
        if (!r.ok) return errors(r.status, r.errors);
        await audit({
          action: "create",
          entity: "admins",
          entityId: r.account.id,
          fields: ["email", "role"],
        });
        return json({ admin: r.account }, 201);
      }
      return null;
    }
    if (!ID.test(a) || b) return null;
    if (method === "PUT") {
      const r = await db.updateAdmin(env.DB, a, await readJson(request, 1024), user.email);
      if (!r.ok) return errors(r.status, r.errors);
      if (r.changed.length)
        await audit({ action: "update", entity: "admins", entityId: a, fields: r.changed });
      return json({ admin: r.account });
    }
    if (method === "DELETE") {
      const r = await db.deleteAdmin(env.DB, a);
      if (!r.ok) return errors(r.status, r.errors);
      await audit({ action: "delete", entity: "admins", entityId: a, fields: [] });
      return json({ deleted: true });
    }
    return null;
  }

  // Public form submissions (editors and admins). No labels in the log: these are alumni.
  if (section === "submissions") {
    if (!submissionsEnabled(env)) return null;
    if (!a)
      return method === "GET"
        ? json({ items: await listSubmissions(env.DB, deps.nowMs?.() ?? Date.now()) })
        : null;
    if (!ID.test(a)) return null;
    if (!b && method === "PUT") {
      const r = await updateSubmission(env.DB, a, await readJson(request, JSON_LIMIT));
      if (!r.ok) return errors(r.status, r.errors);
      if (r.changed.length)
        await audit({ action: "update", entity: "submissions", entityId: a, fields: r.changed });
      return json({ item: r.item });
    }
    if (b === "approve" && method === "POST") {
      const r = await approveSubmission(
        env.DB,
        a,
        (await readJson(request, 1024)) as { visible?: unknown; verified?: unknown },
        user.email,
      );
      if (!r.ok) return errors(r.status, r.errors);
      await audit({ action: "approve", entity: "submissions", entityId: a, fields: [] });
      await audit({
        action: "create",
        entity: "alumni",
        entityId: r.alumniId,
        fields: ["consent", ...(r.visible ? ["visible"] : [])],
      });
      invalidatePublicCache();
      return json({ alumniId: r.alumniId });
    }
    if (b === "reject" && method === "POST") {
      const r = await rejectSubmission(env.DB, a, user.email);
      if (!r.ok) return errors(r.status, r.errors);
      await audit({ action: "reject", entity: "submissions", entityId: a, fields: [] });
      return json({ rejected: true });
    }
    return null;
  }

  // "Refresh papers now": starts the deploy workflow on GitHub (editors and admins).
  if (section === "refresh-papers" && !a && method === "POST") {
    if (!refreshConfig(env).enabled) return null;
    const r = await refreshPapers(env, user.email, deps);
    if (!r.ok) return json({ error: r.error }, r.status);
    await audit({ action: "refresh_papers", entity: "papers", fields: [] });
    return json({ ok: true, message: "Started. The site updates in a few minutes." });
  }

  // Unused photos in R2 (admin only): count first, then delete on confirmation.
  if (section === "media" && (a === "unused" || a === "cleanup") && !b) {
    if (!hasRole(user, "admin")) return forbidden();
    if (!hasMedia(env))
      return json(
        { error: "Photo storage (R2) is not set up on this site, so there is nothing to clean." },
        503,
      );
    // Local development builds may shorten the 24-hour margin (removed from production builds).
    const minAge = (__MESAC_DEV_ADMIN__ ? devCleanupMinAgeMs(env) : null) ?? MIN_AGE_MS;
    const now = deps.nowMs?.() ?? Date.now();
    if (a === "unused" && method === "GET") {
      const { keys: _keys, ...counts } = await findUnused(env, now, minAge);
      return json(counts);
    }
    if (a === "cleanup" && method === "POST") {
      const r = await deleteUnused(env, url.origin, now, minAge);
      await audit({
        action: "cleanup",
        entity: "media",
        label: `${r.deleted} deleted`,
        fields: [],
      });
      return json(r);
    }
    return null;
  }

  if (section === "audit" && !a && method === "GET") {
    return json({
      entries: await db.listAudit(env.DB, url.searchParams.get("before") ?? undefined),
    });
  }

  if (section === "upload" && !a && method === "POST") {
    const param = url.searchParams.get("profile");
    if (param !== null && param !== "hero")
      return errors(400, { profile: "must be hero or absent" });
    const profile = param === "hero" ? "hero" : "photo";
    const bytes = await readLimited(request, uploadLimit(profile));
    const r = await storeUpload(env, request.headers.get("content-type") ?? "", bytes, profile);
    if (!r.ok) return json({ error: r.error }, r.status);
    await audit({ action: "upload", entity: "media", entityId: r.path.slice(7), fields: [] });
    return json({ path: r.path }, 201);
  }

  return null;
}
