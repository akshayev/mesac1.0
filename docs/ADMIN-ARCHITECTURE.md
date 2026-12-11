# Admin dashboard: how it works

Technical reference. For setting things up, see [OWNERS-START-HERE.md](OWNERS-START-HERE.md).

The MESAC site can run in two modes. The switch is one GitHub secret, `D1_DATABASE_ID`.

|                                                  | **Sheet mode** (default)                         | **Dashboard mode**                         |
| ------------------------------------------------ | ------------------------------------------------ | ------------------------------------------ |
| Team, achievements, placements, alumni, settings | Google Sheet, copied into the build every night  | Cloudflare D1 database, edited at `/admin` |
| Question papers                                  | Google Drive                                     | Google Drive (unchanged)                   |
| Photos                                           | Links (https, Drive, `people/…`)                 | Links, or uploads stored in Cloudflare R2  |
| `/admin`                                         | "Page not found"                                 | The dashboard, behind Cloudflare Access    |
| A change appears on the site                     | After the next build (nightly or "Run workflow") | Within about a minute                      |

## The picture

```
 Visitor ──► Cloudflare ──► Worker (this site)
                              │
                              ├─ /archive ............ Drive index built into the site
                              ├─ /, /team, /alumni ... ─┬─ Sheet mode:     snapshot built into the Worker
                              │                         └─ Dashboard mode: D1 (visible rows only), cached 60 s
                              └─ /media/<random>.webp  R2 photo, cached 7 days

 Committee ──► Cloudflare Access (email one-time PIN; only listed emails)
                 │ adds a signed token (Cf-Access-Jwt-Assertion)
                 ▼
               Worker /admin, /admin/api
                 1. token signature, issuer, audience and expiry are checked against Access's public keys
                 2. the email must be an active row in the `admins` table (role editor or admin)
                 3. every change: same-site check + custom header, size limit, validation, activity log
                 ▼
               D1 (content, settings, admins, activity log)     R2 (uploaded photos)

 GitHub Actions (nightly, on push to main, or "Run workflow")
   tests ► build (+ wrangler config) ► check:deploy ► [D1 migrations ► first admins ► page content] ► deploy
```

## What lives where

| What                                       | Where                                                                                                                                                                   |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Database tables                            | `migrations/0001_init.sql` (how to add a change: `migrations/README.md`)                                                                                                |
| Server code (no extra libraries)           | `src/server/`: `auth.ts` (sign-in), `db.ts` + `sql.ts` (database), `admin-api.ts` (dashboard API), `media.ts` (photos), `public-data.ts` (what pages read), `routes.ts` |
| Field rules shared with the Sheet pipeline | `scripts/lib/validate.mjs` (links, linkedin.com only for alumni, email, phone, lists, photos, settings keys)                                                            |
| What each section edits                    | `src/shared/entities.ts`                                                                                                                                                |
| Dashboard screens                          | `src/routes/admin*.tsx`, `src/components/admin/`                                                                                                                        |
| Final Cloudflare config                    | `scripts/render-wrangler.mjs` (adds D1/R2/Access only when `D1_DATABASE_ID` is set)                                                                                     |
| Deploy guard                               | `scripts/check-deploy.mjs`                                                                                                                                              |
| First admins                               | `scripts/bootstrap-admins.mjs` (only while the admin list is empty)                                                                                                     |
| One-time Sheet → D1 copy                   | `scripts/import-sheet-to-d1.mjs` (writes a SQL file; no network)                                                                                                        |
| Tests                                      | `scripts/tests/admin-*.test.mjs`, `d1-tools.test.mjs` (Node's built-in SQLite stands in for D1)                                                                         |

## Security model

- **Two locks on the door.** Cloudflare Access lets only the emails in its policy reach `/admin` at all. The Worker
  then checks the Access token itself (RS256 signature with Access's published keys, issuer, audience tag, expiry), and
  requires the email to be an active admin in the database. If anything is missing or wrong (no token, Access not
  configured, unknown email, deactivated account), the answer is "no".
- **Roles.** `editor`: edit, hide, reorder and delete content (alumni only hidden, not deleted). `admin`: also manage
  the admin list and delete alumni permanently. The last active admin cannot be removed or demoted.
- **Changes** must be JSON, come from the site itself (`Origin` check), carry the `X-MESAC-Admin` header, and stay under
  32 KB (64 KB for achievements). Every field is validated with the same rules as the Sheet. All SQL is prepared
  statements; no request text is ever pasted into SQL.
- **Alumni consent** is enforced three times: the form will not show someone without the consent box, the server
  refuses it, and the database itself has a rule (`CHECK (visible = 0 OR consent = 1)`). Withdrawing consent hides the
  person. Public pages read only rows that are visible and consented.
- **Activity log.** Who changed what and when, with field _names_ only. Team, achievements, placements and settings
  also get a short label (their content is public anyway); alumni and admin entries never do, so no alumni name,
  email or phone is ever written to the log.
- **Photos.** The browser shrinks them (max 600 px WebP). The server accepts only JPEG, PNG or WebP, checked from the
  file's first bytes, at most 300 KB, under a random 128-bit name. The home page background (`hero_image`) alone may
  be 1600 px / 400 KB (`/admin/api/upload?profile=hero`); the size is checked again when a photo is saved into a field,
  so a large upload cannot be used anywhere else. They are served with `nosniff` and a sandboxing content policy. A
  photo is deleted when the last row or photo setting using it is deleted or changed.
- **Page texts** (hero, About, Department, Contact, Privacy notes) are rows in `settings`; the activity cards,
  programs and laboratories are tables (`migrations/0004_page_content.sql`). Long texts are rendered as React text
  nodes split into paragraphs (`src/components/Paragraphs.ts`): no HTML, markdown or links. The map link must parse
  as `https://www.google.com/maps/embed` (checked on save and again before it reaches the iframe). `privacy_body` is
  admin-only, enforced by the server. The built-in content is copied in once by `scripts/seed-page-content.mjs`
  (deploy) and never overwrites anything.
- **Headers.** Everything under `/admin` is `no-store`, `noindex` and cannot be framed. `robots.txt` disallows `/admin`.
- **Local development** has a sign-in shortcut (`ADMIN_DEV_EMAIL`) that works only in a special build (`dev:admin`,
  output in `.output-dev`) and only on `localhost`. Normal builds remove it completely. A test proves this, and the
  deploy check refuses any build that contains it.
- **Secrets** live only in GitHub secrets. The workflow passes them as environment variables, never inside shell
  commands, and the bootstrap script validates every email and prints counts only.

## The public alumni form (optional)

```
 Alumnus ──► /alumni/join (exists only when D1 + TURNSTILE_SITE_KEY + TURNSTILE_SECRET_KEY + SUBMISSION_SALT)
               │ Turnstile widget (site key from the server)
               ▼
             POST /api/alumni-submission
               1. same-site Origin + X-MESAC-Form header, JSON only, max 8 KB
               2. hidden honeypot field filled -> "thank you", nothing stored
               3. consent box ticked, for the current wording (src/shared/consent.ts, versioned)
               4. same validators as everywhere (linkedin.com, phone, email); no photo accepted
               5. at most 3 per visitor per day (SHA-256 of salt + IP, never the IP) and 50 waiting overall
               6. Turnstile token checked with Cloudflare (5 s timeout; anything but success = refused)
               ▼
             alumni_submissions (status pending) ── never read by public pages
               ▼  editor/admin in Submissions: edit, add photo, approve (shown or hidden) or reject
             approve: one atomic step creates the alumni row (consent_source 'form', consent time from the form)
                      and empties the submission's personal fields -> PII-free consent record remains
             reject:  personal fields emptied at once; row deleted at the next queue load
             pending > 30 days: deleted at the next queue load
```

The database refuses a reviewed submission that still holds personal fields (CHECK). Errors and logs name fields only.
The two secrets are Worker secrets uploaded by the workflow (`wrangler secret bulk`), never in `wrangler.json`;
the site key is public. Turnstile has a free plan.

## Backups, papers refresh, unused photos

- **Backups** (`.github/workflows/backup.yml`, `scripts/backup-d1.mjs`): weekly and on demand, only when
  `D1_DATABASE_ID` is set. `wrangler d1 export` → gzip → `openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -md sha256`
  with the passphrase read from `BACKUP_PASSPHRASE` in the environment (never on a command line) → private artifact,
  30 days, with an HMAC tamper check next to it. The plaintext files are deleted in the same step; the log shows only size and rows per table.
  CBC has no built-in tamper detection; the artifact is private to the repository's readers and only an owner restores
  it. Restore with `scripts/decrypt-backup.mjs` into a new database first. R2 photos are not included.
- **Refresh papers now** (`src/server/refresh.ts`): `POST /admin/api/refresh-papers` (editor or admin) calls GitHub's
  `workflow_dispatch` for `GITHUB_WORKFLOW_FILE` in `GITHUB_REPO` on `main`, with the fine-grained
  `GITHUB_DISPATCH_TOKEN`. That token goes only to api.github.com, never to the browser or a log. A 5-minute slot is
  claimed atomically in `settings` under an internal key the public reader ignores; it is released if GitHub refuses.
  GitHub does not allow secret names starting with `GITHUB_`, so the owner's secret is `PAPERS_REFRESH_TOKEN`, and the
  workflow fills the repository and file names.
- **Unused photos** (`src/server/media-cleanup.ts`, admin only): lists the bucket (1000 per page, 5 pages per run),
  considers only names the upload code creates, keeps anything referenced by team, achievements, placements, alumni or
  a pending submission, and anything younger than 24 hours; deletes at most 1000 per run after confirmation. The
  activity log records counts only.

## Hardening after the security review

- **Content-Security-Policy** (one definition: `scripts/lib/csp.mjs`): `script-src 'self'` plus Turnstile, the
  SHA-256 hash of the one inline theme script (`src/lib/theme-script.ts`, hashed at build time by `scripts/csp.mjs`
  into `src/data/generated/csp.json`; a test fails if it is stale) and a **per-request nonce**. TanStack Start writes
  its own inline hydration scripts; `src/server.ts` creates a nonce for every page, passes it to the router in an
  internal header it always overwrites (`x-mesac-csp-nonce`), and the router hands it to TanStack
  (`router.options.ssr.nonce`). `frame-src` allows Drive previews, the Google Map and Turnstile;
  `worker-src 'self' blob:` and `img-src … blob:` let the paper viewer (PDF.js, worker served from `/assets`, run
  with `useWasm: false`, so no `'wasm-unsafe-eval'`) work while `connect-src` stays `'self'`;
  `frame-ancestors 'self'`, `object-src 'none'`, `base-uri`/`form-action 'self'`. Static files get the same policy
  (without a nonce) from `public/_headers`. HSTS (`max-age=15552000`) is sent on https only.
  Emergency switch: the GitHub variable `CSP_MODE=off` removes the CSP header from pages.
- **Alumni form:** approval requires the reviewer to confirm the details with the person (`verified_by_reviewer`
  in the consent log, migration 0003). Per-visitor limit by IPv4 address or IPv6 /64; 15 per hour overall; 50
  waiting. Expired and rejected entries are purged on every stored submission, on the queue screen and on `/me`.
  Turnstile tokens must carry action `alumni-join` and come from this site's hostname (dev builds skip the hostname
  check for Cloudflare's test keys).
- **Access keys:** a failed key fetch is remembered for 30 s (requests are refused, nothing is refetched).
- **Admins:** the last-admin guard is part of the UPDATE/DELETE statement itself, so concurrent changes cannot
  remove the last active admin.
- **Photos:** `Cache-Control: public, max-age=3600`, served from the Worker's edge cache (`caches.default`) and
  purged there when a photo is deleted or replaced. The purge only reaches the data center that handles the delete;
  elsewhere a deleted photo can be served for up to an hour.
- **Backups:** an HMAC-SHA256 tamper check (`.hmac`, key from the passphrase with its own PBKDF2 salt) is written
  next to each encrypted backup and verified by `scripts/decrypt-backup.mjs` before decrypting.
- **Supply chain:** GitHub Actions are pinned to commit SHAs; wrangler 4.166.0 is a devDependency, called with
  `npx --no-install`, so nothing is downloaded while tokens are in the environment.
- **Logs:** unexpected errors are logged by class or code only.

## When the database has a problem

Pages keep showing the last data they read (cached per Worker for 60 seconds). If there is none, the visitor sees the
error page. The site never falls back to the sample data. The archive is unaffected.

## Free-tier limits (at the time of writing; check Cloudflare's pricing pages)

| Service             | Free allowance                                                                   | MESAC's likely use                             |
| ------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------- |
| Workers             | 100,000 requests/day, 10 ms CPU per request                                      | Far below                                      |
| D1                  | 5 GB storage, 5 million rows read/day, 100,000 rows written/day                  | A few thousand rows; reads are cached for 60 s |
| R2                  | 10 GB storage, 1 million writes and 10 million reads per month, no download fees | Photos are ~20–60 KB each                      |
| Access (Zero Trust) | Up to 50 users                                                                   | A handful of committee members                 |
| D1 Time Travel      | Restore to any minute in the last 7 days (free plan)                             | Backups (see OWNERS-START-HERE.md Part D)      |

Cloudflare may ask for a payment method before switching on R2 or Zero Trust, even on the free allowance.
