/**
 * Alumni who add themselves through the public form (/alumni/join), and the approval queue behind it.
 *
 * Switched on only when the database is bound AND TURNSTILE_SITE_KEY, TURNSTILE_SECRET_KEY and
 * SUBMISSION_SALT are set. A submission is never public: an admin or editor approves it, which copies it into
 * the alumni table (consent_source 'form') and empties the personal fields of the submission row.
 *
 * Nothing in this file logs or returns submitted values; errors name the field only.
 */
import { CONSENT_TEXT_VERSION } from "../shared/consent.ts";
import { ENTITIES, type EntityDef, type FieldDef } from "../shared/entities.ts";
import { newId, nowIso } from "./db.ts";
import type { AdminEnv, D1Database } from "./env.ts";
import { hasDatabase } from "./env.ts";
import { HttpError, json, notFound, readJson } from "./http.ts";
import { SQL, SUBMISSION_SQL } from "./sql.ts";
import { validateContent, type FieldErrors, type Values } from "./validate.ts";

export const SUBMISSION_BODY_LIMIT = 8 * 1024;
export const MAX_PER_IP_PER_DAY = 3;
export const MAX_PENDING = 50;
/** Across all visitors: at most this many stored submissions per hour (slows a flood that rotates addresses). */
export const MAX_PER_HOUR = 15;
export const PENDING_DAYS = 30;
export const FORM_HEADER = "x-mesac-form";
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const DAY_MS = 24 * 60 * 60 * 1000;

type Env = AdminEnv & { DB: D1Database };
type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const setting = (env: AdminEnv, key: string) => String(env[key] ?? "").trim();

/** On only with the database, both Turnstile keys and a salt of at least 32 characters. */
export function submissionsEnabled(env: AdminEnv): env is Env {
  return (
    hasDatabase(env) &&
    setting(env, "TURNSTILE_SITE_KEY") !== "" &&
    setting(env, "TURNSTILE_SECRET_KEY") !== "" &&
    setting(env, "SUBMISSION_SALT").length >= 32
  );
}

/** What the public form needs: whether it exists, and the (public) Turnstile site key. */
export function submissionConfig(env: AdminEnv): { enabled: boolean; siteKey: string } {
  return submissionsEnabled(env)
    ? { enabled: true, siteKey: setting(env, "TURNSTILE_SITE_KEY") }
    : { enabled: false, siteKey: "" };
}

const batchRequired = (f: FieldDef): FieldDef =>
  f.name === "batch" ? { ...f, required: true } : f;
/** The public form: the alumni fields without photo (people cannot upload or link one), batch required. */
export const PUBLIC_DEF: EntityDef = {
  ...ENTITIES.alumni,
  fields: ENTITIES.alumni.fields.filter((f) => f.name !== "photo").map(batchRequired),
};
/** What a reviewer may edit before approving: the same, plus a photo (upload or link). */
export const REVIEW_DEF: EntityDef = {
  ...ENTITIES.alumni,
  fields: ENTITIES.alumni.fields.map(batchRequired),
};

/** Only these fields, nothing else (no visible/order/consent flags from outside). */
function validateFields(def: EntityDef, body: Record<string, unknown>, existing?: Values) {
  const names = new Set(def.fields.map((f) => f.name));
  const picked: Record<string, unknown> = {};
  for (const n of names) if (n in body) picked[n] = body[n];
  const { values, errors } = validateContent(def, picked, existing);
  for (const k of ["visible", "consent", "order"]) delete values[k];
  delete errors.visible;
  return { values, errors };
}

/** The widget's action name (Turnstile.tsx renders it; the server requires it back). */
export const TURNSTILE_ACTION = "alumni-join";

export interface TurnstileCheck {
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  /** Hostnames the token may come from (the request's host and the SITE_URL host). */
  hostnames?: string[];
  /**
   * Local development builds only: Cloudflare's test keys answer with hostname "example.com" and no action,
   * so the hostname check is skipped and a missing action is accepted when Cloudflare marks the result as a
   * test-key result. Always false in production builds.
   */
  devBuild?: boolean;
}

/**
 * Turnstile check. Fail-closed: no token, an HTTP error, a timeout, anything but success:true, the wrong
 * action, or a token issued for another hostname is "no".
 */
export async function verifyTurnstile(
  secret: string,
  token: unknown,
  { fetchFn = fetch, timeoutMs = 5000, hostnames = [], devBuild = false }: TurnstileCheck = {},
): Promise<boolean> {
  if (typeof token !== "string" || token === "" || token.length > 2048) return false;
  try {
    const form = new FormData();
    form.set("secret", secret);
    form.set("response", token);
    const res = await fetchFn(SITEVERIFY, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as {
      success?: unknown;
      action?: unknown;
      hostname?: unknown;
      metadata?: { result_with_testing_key?: unknown };
    };
    if (data?.success !== true) return false;
    const testKeyResult = devBuild && data.metadata?.result_with_testing_key === true;
    if (data.action !== TURNSTILE_ACTION && !(testKeyResult && data.action === undefined))
      return false;
    if (devBuild) return true;
    return typeof data.hostname === "string" && hostnames.includes(data.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** SITE_URL's hostname, fixed at build time ("" in tests or when unset). */
function siteUrlHost(): string {
  try {
    return new URL(String(import.meta.env.SITE_URL)).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/** SHA-256(salt | IP) as hex. Used only to count submissions per day; never shown or logged. */
/** "1.2.3.4" -> its 4 bytes; anything else -> null. */
function ipv4(s: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return null;
  const b = m.slice(1).map(Number);
  return b.every((n) => n <= 255) ? b : null;
}

/** An IPv6 address as 8 16-bit groups ("::" expanded, a trailing dotted IPv4 allowed), or null. */
function ipv6Groups(raw: string): number[] | null {
  let s = raw.toLowerCase();
  if (s.startsWith("[") && s.endsWith("]")) s = s.slice(1, -1);
  s = s.replace(/%.*$/, ""); // zone id
  if (!/^[0-9a-f:.]+$/.test(s) || !s.includes(":")) return null;
  const tail = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
  let tailGroups: number[] = [];
  if (tail) {
    const b = ipv4(tail[1]);
    if (!b) return null;
    tailGroups = [(b[0] << 8) | b[1], (b[2] << 8) | b[3]];
    s = s.slice(0, -tail[1].length) + "0:0";
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const part = (h: string) => (h === "" ? [] : h.split(":"));
  const left = part(halves[0]);
  const right = halves.length === 2 ? part(halves[1]) : [];
  const missing = 8 - left.length - right.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...left, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...right];
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  const nums = groups.map((g) => parseInt(g, 16));
  if (tail) nums.splice(6, 2, ...tailGroups);
  return nums;
}

/**
 * What the per-visitor limit counts: the full IPv4 address, or the /64 network of an IPv6 address (one
 * household or phone usually gets a whole /64, so counting single IPv6 addresses would be easy to dodge).
 * IPv4-mapped IPv6 (::ffff:1.2.3.4) counts as the IPv4 address.
 */
export function ipKey(raw: string): string {
  const s = String(raw ?? "").trim();
  const v4 = ipv4(s);
  if (v4) return v4.join(".");
  const g = ipv6Groups(s);
  if (!g) return "unknown";
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff)
    return [g[6] >> 8, g[6] & 255, g[7] >> 8, g[7] & 255].join(".");
  return `${g
    .slice(0, 4)
    .map((x) => x.toString(16))
    .join(":")}::/64`;
}

export async function hashIp(salt: string, ip: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}|${ip}`));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

// Friendly, deliberately vague messages: they never repeat what was sent or explain the limits.
const TRY_LATER = "We cannot take more submissions right now. Please try again tomorrow.";
const CHECK_FAILED = "The spam check did not pass. Please complete it again and resubmit.";

export interface SubmitDeps {
  fetchFn?: typeof fetch;
  /** Clock for tests (milliseconds). */
  nowMs?: () => number;
  /** Tests: the SITE_URL hostname (normally fixed at build time). */
  siteHost?: string;
  timeoutMs?: number;
}

/** POST /api/alumni-submission */
export async function handlePublicSubmission(
  request: Request,
  env: AdminEnv,
  deps: SubmitDeps = {},
): Promise<Response> {
  if (!submissionsEnabled(env)) return notFound();
  if (request.method !== "POST") return notFound();
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if (
    origin !== new URL(request.url).origin ||
    (site && site !== "same-origin") ||
    request.headers.get(FORM_HEADER) !== "1"
  ) {
    return json({ error: "Please reload the page and try again." }, 403);
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await readJson(request, SUBMISSION_BODY_LIMIT);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      throw new HttpError(400, "");
    body = parsed as Record<string, unknown>;
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 400;
    const error =
      status === 413
        ? "That is too much text. Please shorten it."
        : "Please reload the page and try again.";
    return json({ error }, status);
  }

  // Hidden field that people never see: anything in it means a bot. Pretend success, store nothing.
  if (typeof body.website === "string" && body.website.trim() !== "") return json({ ok: true });

  if (body.consentVersion !== CONSENT_TEXT_VERSION)
    return json({ error: "The consent wording has changed. Please reload the page." }, 409);

  const allowed = new Set([
    ...PUBLIC_DEF.fields.map((f) => f.name),
    "consent",
    "consentVersion",
    "website",
    "token",
  ]);
  const errors: FieldErrors = {};
  if ("photo" in body) errors.photo = "Photos cannot be sent with this form.";
  for (const key of Object.keys(body))
    if (!allowed.has(key) && key !== "photo") errors._ = "Please reload the page and try again.";
  if (body.consent !== true) errors.consent = "Please tick the consent box to continue.";
  const checked = validateFields(PUBLIC_DEF, body);
  Object.assign(errors, checked.errors);
  if (Object.keys(errors).length) return json({ errors }, 400);

  const now = deps.nowMs?.() ?? Date.now();
  const since = new Date(now - DAY_MS).toISOString();
  const ipHash = await hashIp(
    setting(env, "SUBMISSION_SALT"),
    ipKey(request.headers.get("cf-connecting-ip") ?? ""),
  );
  const [byIp, pending, lastHour] = await Promise.all([
    env.DB.prepare(SUBMISSION_SQL.countByIpSince).bind(ipHash, since).first<{ n: number }>(),
    env.DB.prepare(SUBMISSION_SQL.countPendingSince)
      .bind(new Date(now - PENDING_DAYS * DAY_MS).toISOString())
      .first<{ n: number }>(),
    env.DB.prepare(SUBMISSION_SQL.countSince)
      .bind(new Date(now - 60 * 60 * 1000).toISOString())
      .first<{ n: number }>(),
  ]);
  if (
    Number(byIp?.n ?? 0) >= MAX_PER_IP_PER_DAY ||
    Number(pending?.n ?? 0) >= MAX_PENDING ||
    Number(lastHour?.n ?? 0) >= MAX_PER_HOUR
  )
    return json({ error: TRY_LATER }, 429);

  const human = await verifyTurnstile(setting(env, "TURNSTILE_SECRET_KEY"), body.token, {
    fetchFn: deps.fetchFn,
    timeoutMs: deps.timeoutMs,
    hostnames: [new URL(request.url).hostname.toLowerCase(), deps.siteHost ?? siteUrlHost()].filter(
      Boolean,
    ),
    // Removed in production builds (the flag is the literal false there).
    devBuild: __MESAC_DEV_ADMIN__ ? true : false,
  });
  if (!human) return json({ error: CHECK_FAILED }, 400);

  const v = checked.values;
  const at = new Date(now).toISOString();
  await env.DB.prepare(SUBMISSION_SQL.insert)
    .bind(
      newId(),
      at,
      v.name,
      v.batch,
      v.department,
      v.currentRole,
      v.company,
      v.location,
      v.linkedin,
      v.email,
      v.phone,
      v.helpWith,
      CONSENT_TEXT_VERSION,
      at,
      ipHash,
    )
    .run();
  await purgeSubmissions(env.DB, now);
  return json({ ok: true });
}

// ---------------------------------------------------------------------------------------------------------
// Review queue (admin API)
// ---------------------------------------------------------------------------------------------------------

export interface Submission extends Values {
  id: string;
  createdAt: string;
  consentTextVersion: string;
  consentAt: string;
}

const toSubmission = (r: Row): Submission => ({
  id: str(r.id),
  createdAt: str(r.created_at),
  name: str(r.name),
  batch: str(r.batch),
  department: str(r.department),
  currentRole: str(r.current_role),
  company: str(r.company),
  location: str(r.location),
  photo: str(r.photo),
  linkedin: str(r.linkedin),
  email: str(r.email),
  phone: str(r.phone),
  helpWith: str(r.help_with),
  consentTextVersion: str(r.consent_text_version),
  consentAt: str(r.consent_at),
});

/** Deletes rejected rows and pending rows older than 30 days, then lists what is pending. */
/**
 * Deletes rejected rows and pending rows older than 30 days. Runs whenever the queue is opened, after every
 * stored public submission and whenever an admin's dashboard loads (/admin/api/me), so the 30-day promise
 * holds even if nobody opens the queue.
 */
export async function purgeSubmissions(db: D1Database, now = Date.now()): Promise<void> {
  await db
    .prepare(SUBMISSION_SQL.purge)
    .bind(new Date(now - PENDING_DAYS * DAY_MS).toISOString())
    .run();
}

export async function listSubmissions(db: D1Database, now = Date.now()): Promise<Submission[]> {
  await purgeSubmissions(db, now);
  const { results } = await db.prepare(SUBMISSION_SQL.listPending).all<Row>();
  return results.map(toSubmission);
}

async function getPending(db: D1Database, id: string) {
  const row = await db.prepare(SUBMISSION_SQL.getPending).bind(id).first<Row>();
  return row ? toSubmission(row) : null;
}

type Result<T> = ({ ok: true } & T) | { ok: false; status: 400 | 404; errors: FieldErrors };

/** Fix typos (or add a photo) before approving. */
export async function updateSubmission(
  db: D1Database,
  id: string,
  body: unknown,
): Promise<Result<{ item: Submission; changed: string[] }>> {
  const before = await getPending(db, id);
  if (!before) return { ok: false, status: 404, errors: { _: "Not found." } };
  if (!body || typeof body !== "object" || Array.isArray(body))
    return { ok: false, status: 400, errors: { _: "The request body must be a JSON object." } };
  const input = body as Record<string, unknown>;
  const names = new Set(REVIEW_DEF.fields.map((f) => f.name));
  const errors: FieldErrors = {};
  for (const k of Object.keys(input))
    if (!names.has(k)) errors[k] = "is not a field of this section";
  const { values, errors: fieldErrors } = validateFields(REVIEW_DEF, input, before);
  Object.assign(errors, fieldErrors);
  if (Object.keys(errors).length) return { ok: false, status: 400, errors };
  await db
    .prepare(SUBMISSION_SQL.update)
    .bind(
      values.name,
      values.batch,
      values.department,
      values.currentRole,
      values.company,
      values.location,
      values.photo,
      values.linkedin,
      values.email,
      values.phone,
      values.helpWith,
      id,
    )
    .run();
  const item = (await getPending(db, id)) as Submission;
  const changed = REVIEW_DEF.fields.map((f) => f.name).filter((k) => before[k] !== item[k]);
  return { ok: true, item, changed };
}

/**
 * One atomic batch: create the alumni row (consent from the form, at the time they gave it) and empty the
 * submission's personal fields, keeping it as the consent log.
 */
export async function approveSubmission(
  db: D1Database,
  id: string,
  options: { visible?: unknown; verified?: unknown },
  actor: string,
): Promise<Result<{ alumniId: string; visible: boolean }>> {
  if (options.visible !== undefined && typeof options.visible !== "boolean")
    return { ok: false, status: 400, errors: { visible: "visible must be true or false." } };
  // The reviewer must have confirmed the details with the person (anyone can type someone else's details).
  if (options.verified !== true)
    return {
      ok: false,
      status: 400,
      errors: { verified: "Confirm these details with the person first, then tick the box." },
    };
  const s = await getPending(db, id);
  if (!s) return { ok: false, status: 404, errors: { _: "Not found." } };
  const visible = options.visible !== false;
  const next = await db.prepare(SQL.alumni.nextOrder).first<{ next: number }>();
  const alumniId = newId();
  const at = nowIso();
  await db.batch([
    db
      .prepare(SQL.alumni.insert)
      .bind(
        s.name,
        s.batch,
        s.department,
        s.currentRole,
        s.company,
        s.location,
        s.photo,
        s.linkedin,
        s.email,
        s.phone,
        s.helpWith,
        1,
        s.consentAt,
        "form",
        alumniId,
        visible ? 1 : 0,
        next?.next ?? 1,
        at,
        at,
        actor,
      ),
    db.prepare(SUBMISSION_SQL.strip).bind("approved", actor, at, alumniId, 1, id),
  ]);
  return { ok: true, alumniId, visible };
}

/** Rejecting empties the personal fields at once; the row itself goes at the next queue load. */
export async function rejectSubmission(
  db: D1Database,
  id: string,
  actor: string,
): Promise<Result<object>> {
  if (!(await getPending(db, id))) return { ok: false, status: 404, errors: { _: "Not found." } };
  await db.prepare(SUBMISSION_SQL.strip).bind("rejected", actor, nowIso(), null, 0, id).run();
  return { ok: true };
}

/** For the dashboard banner: how full the waiting queue is (entries from the last 30 days). */
export async function queueStatus(db: D1Database, now = Date.now()) {
  const row = await db
    .prepare(SUBMISSION_SQL.countPendingSince)
    .bind(new Date(now - PENDING_DAYS * DAY_MS).toISOString())
    .first<{ n: number }>();
  return { pending: Number(row?.n ?? 0), cap: MAX_PENDING };
}
