# MESAC website: handover guide

For next year's committee. You do not need to be a programmer for most of this. Day-to-day work happens in **Google Drive** (question papers) and **one Google Sheet** (team, achievements, placements, alumni, settings). The website rebuilds itself from them every night.

> **Owners** (the people holding the Google, Cloudflare and GitHub accounts): start with
> [docs/OWNERS-START-HERE.md](docs/OWNERS-START-HERE.md). It covers the launch, the optional dashboard, alumni form,
> backups, key rotation and troubleshooting. This file is about day-to-day content.

---

## 1. What this site is

- A public website for the Mechanical Engineering Students' Association (MESAC), CUSAT.
- The main feature is the **question paper archive** (`/archive`). The files live in a Google Drive folder; the site lists them, lets people preview and download them.
- Team, achievements, placements, alumni, contact details and the home-page numbers come from a **Google Sheet**.
- There are **no visitor accounts and no forms**. Nothing is stored about visitors (see `/privacy`).
- Optional: an **admin dashboard** (`/admin`) can replace the Sheet for team, achievements, placements, alumni and settings. It is off until the owners set it up on Cloudflare (section 11).
- It is built with React + TanStack Start and runs on **Cloudflare Workers** (free plan). A **GitHub Action** rebuilds and publishes it.

Where things are:

| What                                    | Where                                 |
| --------------------------------------- | ------------------------------------- |
| Question papers                         | Google Drive folder "Mesac-Academics" |
| Team, achievements, alumni and the rest | The MESAC Google Sheet (5 tabs)       |
| Code                                    | This GitHub repository                |
| Publishing                              | GitHub → Actions → "Build and deploy" |
| Hosting                                 | Cloudflare → Workers → `mesac-cusat`  |

---

## 2. Adding or fixing question papers (Google Drive)

You never edit the website for this. Put the file in the right folder with the right name, then refresh the site (section 5).

### Folder layout

```
Mesac-Academics/
  S1-8/
    S5/                              <- semester folder: S1 ... S8
      PYQ/<Subject>/<YYYY> Scheme/<file>          university question papers
      Internals/<Subject>/<YYYY-YY> Batch/<file>  internal exam papers
      Notes/<Subject>/<YYYY-YY> Batch/<file>      notes
      Syllabus/<YYYY> Scheme/<file>               syllabus
      LAB/<Lab name>/<file>                       lab manuals
    S7/Data Book/<file>                           hidden (see below)
  GATE/
    PYQ/<year>/<file>                             GATE papers
    Study Material/<file>                         hidden (see below)
```

Extra spaces, capital letters and a trailing space in folder names are fine; the site cleans them up. S8 can have scheme folders directly under `PYQ` (no subject folder).

### File names for question papers

```
<Subject> <YYYY> <Month> (<Scheme year> Ad).pdf
Thermal Engineering 2021 Nov (2019 Ad).pdf
```

- `Month` may be short or odd (`Nov`, `Sept`, `Janu`, `June`). "Ad" means _admission year_, so `(2019 Ad)` is shown as **2019 scheme**.
- Internal exam files can have any name ("1st internals qp.pdf"); the title is built from the folder path. A file in a `PYQ` folder whose name contains the word "internal" is treated as an internal paper.

### Subject names

The list of subjects is `src/data/subjects.json` (semester, name, alternative spellings). If a folder name is not recognised, the paper still appears under the cleaned folder name, and the build report lists it. To merge it into the right subject, add the spelling to that subject's `aliases`. Subjects marked `"confirm": true` (Linear Algebra, NSM, CADA) have names that still need confirming.

### Hidden on purpose

Files under `Data Book` and `GATE/Study Material` are **never shown** (copyright is unclear: they are published books). Do not change that unless you have permission. They are kept out of `archive.json`, the sitemap and `public/files`, and the build report only counts them (no names or ids, because the report is uploaded from a public repository). To show one anyway, find its id in Drive and give it `"hide": false` in the overrides file below.

### Fixing one file without renaming it: `src/data/archive-overrides.json`

```json
{
  "<Drive file id>": { "title": "Corrected title", "semester": 5, "hide": false },
  "<another file id>": { "hide": true }
}
```

The Drive file id is the long code in the file's share link. Any field from the file's entry in `src/data/generated/archive.json` can be overridden; `"hide": true` removes a file from the site. Edit it on GitHub (pencil icon), commit to `main`.

### Sharing rules (important)

- The Drive folder must be shared as **"Anyone with the link: Viewer"**. Never give "Editor" to "anyone".
- Only committee members who maintain files should be Editors, by name.
- If a file is owned by a personal account, the build report lists it. Ask the owner to move it into the shared folder so it does not disappear when they leave.

### Download quota

Google limits how often one file can be downloaded. If a visitor sees "too many downloads", the site already tells them to use **Open in Drive → Make a copy**. Every visible PDF up to **24 MiB** is also copied to the website at build time (Cloudflare's limit per file is 25 MiB; the size is checked in exact bytes). Those copies open in the site's own viewer and download from the site, so most visitors never touch Drive at all.

### How papers open on the site

- **The site has its own copy** (most PDFs): "Load preview" opens the paper right on the page (no Google sign-in). Download saves it with a readable name, e.g. `Thermal Engineering - November 2021 - S5 (2019 scheme).pdf`. If the built-in viewer fails or takes more than 15 seconds, Drive's viewer is shown instead, and after that a plain "Open PDF" link.
- **Drive only** (over 24 MiB, or the copy failed): Drive's viewer loads after the tap. Open in Drive · Download · Report are always visible. After 8 seconds, "Preview not loading?" gives three steps.
- **Downloads turned off by the owner** (Drive's "Viewers can't download"): the file is never copied, and Download is disabled with the reason. Open in Drive still works.
- **Not shared properly** (Drive answered 404, notFound or insufficientFilePermissions at the last build): the paper is still listed, but it shows "This file isn't shared properly right now" with Report and Open in Drive instead of Preview/Download. Fix the sharing (below) and refresh the site.
- In Instagram, Facebook, WhatsApp, LINE or Snapchat's built-in browser, a one-line tip suggests opening the page in Chrome or Safari.

### Access check and deploy thresholds

Every real build checks each visible file. `data/drive-report.md` → **Access health** lists, for visible files only (path and Drive id), the files that are unavailable, could not be downloaded (with a plain reason), are over the size cap, have downloads turned off, or are missing metadata.

| Situation                                  | Without `DEPLOY`                           | With `DEPLOY=1` (the deploy workflow)                               |
| ------------------------------------------ | ------------------------------------------ | ------------------------------------------------------------------- |
| Up to 25% of visible files unavailable     | warning                                    | warning, deploy continues                                           |
| More than 25% of visible files unavailable | warning                                    | **build fails**, message points to `data/drive-report.md`           |
| No visible file could be reached at all    | warning                                    | **build fails** (usually a wrong key, or the whole folder unshared) |
| Quota exceeded, Drive busy (5xx)           | listed as "retry tomorrow" / "retry later" | never marks a file, never fails the deploy by itself                |

The limits live in `scripts/lib/drive-health.mjs` (`MAX_UNAVAILABLE_SHARE`).

### Troubleshooting papers

| What a student sees                                          | Likely cause                                                                                                              | What to do                                                                                                                              |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| "This file isn't shared properly right now"                  | The file (or its folder) is not "Anyone with the link: Viewer", or it was moved out of the shared folder                  | In Drive: Share → General access → Anyone with the link → Viewer. Then Refresh papers (section 5).                                      |
| Drive's preview is blank or says "You need access"           | Phone is signed in to several Google accounts, or a private/incognito window blocks Drive's cookies, or an in-app browser | Use the steps in "Preview not loading?": open in a new tab; sign in with the CUSAT-mail account or use Chrome/Safari; download instead. |
| "Too many users have viewed or downloaded this file"         | Drive's daily download quota for that file                                                                                | Open in Drive → Make a copy, or try tomorrow. Files up to 24 MiB avoid this once the site has copied them.                              |
| Download button is grey: "Downloads turned off by the owner" | The owner ticked "Viewers and commenters can't download"                                                                  | If that was not intended, the owner unticks it in Drive's share settings (gear icon).                                                   |
| Built-in viewer shows "Our viewer couldn't open this file"   | The copy is damaged or uses something PDF.js cannot draw                                                                  | Drive's viewer is used automatically. Report the file so it can be re-uploaded.                                                         |
| Paper missing from the site                                  | Wrong folder or name, or hidden on purpose                                                                                | Check `data/drive-report.md` (Unparsed, Unmatched subject, Hidden) and section 2.                                                       |
| Build failed: "… are not shared properly (limit 25%)"        | Many files lost their sharing (for example a folder was moved)                                                            | Open the report, fix sharing on the listed files or their folder, run the workflow again.                                               |
| Build failed: "none of the … visible files could be reached" | The API key is wrong or restricted, or the root folder is not shared                                                      | Check the `GOOGLE_API_KEY` secret and the root folder's sharing.                                                                        |

### Test the papers like a student

Do this after every change to sharing, and before the launch. Pick one paper the site has copied (the document page says "Opens right here") and one larger Drive-only paper, if any.

| Setup                                                                            | Do                                                   | You should see                                                                                                                                                                                     |
| -------------------------------------------------------------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phone, **not signed in** to Google (private tab or a browser without an account) | Open a paper's page, tap Load preview, then Download | Own copy: pages appear with "Page 1 / N", and Download saves `<Subject> - <Month Year> - S<n> (<scheme>).pdf`. Drive-only: Drive's viewer, or "Preview not loading?" after 8 s with working links. |
| Phone signed in to **two Google accounts**                                       | Same                                                 | Own copy: unaffected. Drive-only: if Drive's viewer is blank, step 1 of the helper (new tab) opens it.                                                                                             |
| **Incognito / private** window on a laptop                                       | Same, plus Expand and the arrow keys                 | Full-screen viewer; ←/→ change page, + / − zoom, Esc closes.                                                                                                                                       |
| **Instagram or WhatsApp** in-app browser (send yourself the link)                | Open it, tap Load preview                            | The tip "Papers open best in Chrome or Safari" at the top of the preview. Own copy still opens.                                                                                                    |
| **Slow data** (Chrome DevTools → Network → Slow 3G, or real 2G/3G)               | Tap Load preview                                     | "Opening the paper…" then pages. If it takes over 15 s, Drive's viewer appears with a note. No blank box, no dead button.                                                                          |
| **College Wi-Fi**                                                                | Open three different papers                          | Same as above. If Drive is blocked on that network, own copies still open and download, and Drive-only papers show the helper after 8 s.                                                           |

For an unavailable paper (listed in the report), check that the page shows the message, **Report it** and **Try Open in Drive**, and no Preview or Download.

---

## 3. Editing team, achievements, placements, alumni and settings (Google Sheet)

The Sheet has **five tabs**. The first row of each tab holds the column names (keep them exactly, in lowercase with underscores).

### Common columns

- **order**: number; lower numbers appear first. Empty is allowed (those go last, alphabetically).
- **visible**: `TRUE` or `FALSE`. `FALSE` hides the row without deleting it. Empty means visible.
- A row with an empty `name` (or `title`) is skipped.

### `team`

`name, role, group, photo, linkedin, email_public, order, visible`

- **group** becomes a heading on the Team page (e.g. `Faculty`, `Core Committee`, `Division Heads`). Groups are listed by their lowest `order`.
- **email_public** is shown on the site. Leave it empty unless the person agrees.
- **Head of Division / faculty:** the old data disagreed about who this is, so no faculty are shown until confirmed. Ask the department office, then add the person here with `group = Faculty`.

### `achievements`

`title, date, category, description, image, link, order, visible`

- **date** can be `2026-03-14`, `14/03/2026` or `14 Mar 2026` (day first). Bad dates are kept but shown without a date.
- **link**: a full `https://...` address (shows a "Read more" button).

### `placements`

`name, company, role, batch, photo, linkedin, order, visible`

There is deliberately **no salary/package column**. Rows without a `company` are skipped.

### `alumni`

`name, batch, department, current_role, company, location, photo, linkedin, email_public, phone_public, help_with, consent, order, visible`

A person appears on the **Alumni Connect** page (`/alumni`) only if `consent` is `TRUE` (or `yes` / `1`), `visible` is not `FALSE` and `name` is filled. An empty `consent` means **no**.

- **help_with**: a list separated by semicolons, e.g. `Career advice; Referrals; Higher studies`. Shown as chips and as a filter.
- **linkedin**: a full `https://` address on `linkedin.com` (such as `https://www.linkedin.com/in/...`); other links are dropped and the person is still listed. **email_public**: one email address.
- **phone_public**: leave empty unless the person clearly agreed to show their number. Digits, spaces, dashes and a leading `+` only; a 10-digit Indian number becomes `+91...`. Format the column as **Plain text** (Format → Number), or Sheets may read `+91...` as a calculation.
- **photo**: as for the other tabs (see Photos below).
- `data/sheet-report.md` shows how many rows were skipped for missing consent, and row numbers only.

> **Warning: a published CSV contains every row and every column of the tab**, including rows without consent and hidden rows. Anyone who has the link can read them. So type contact details **only after** the person has agreed, never collect phone numbers without clear consent, and keep consent records and waiting lists somewhere else (not in this tab).

**Adding an alumnus**

1. Ask first. Get written consent (an email or message is enough) that says which details may be public.
2. Keep that record **outside this repository** and outside the published tab, for example in the committee's private Drive folder.
3. Add the row with only the agreed details and set `consent` to `TRUE`.
4. Refresh the site (section 5) and check `/alumni`.

**Removing or correcting an alumnus (within 48 hours of the request)**

1. Set `visible` to `FALSE`, and delete their email, phone and other details they want gone (the published CSV still shows hidden rows).
2. Wait about 5 minutes, then run the workflow (section 5). To correct a detail, edit the cell and run it too.
3. If the run fails with **"alumni: only N entries, less than half"** (likely while the list is small), run it again with **allow_shrink** ticked. If it fails for any other reason (even in another tab), fix that now: the old page, with the person on it, stays live until a run succeeds.
4. If you added their photo to `public/people/`, delete that file and merge the change into `main`.
5. Open `/alumni` on the live site, confirm the change, and reply to the person.

Never commit a real `src/data/generated/alumni.json` (what `npm run data:sheet` writes on your computer when the real link is in `.env`): this repository is public and Git keeps old versions. Undo it with `git checkout src/data/generated/alumni.json data/sheet-report.md`.

Create this tab with its header row even before anyone has agreed: the `SHEET_ALUMNI_CSV` secret is required to deploy, and the page then says "coming soon".

### `settings`

Two columns, `key` and `value`. An empty value (or a missing key) either hides that item or shows the built-in text;
the table says which. Long texts: a blank line starts a new paragraph. Everything is shown as plain text (no HTML,
formatting or links).

| key                                                                                 | what it does                                                                                                                                                                                              |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hero_title`, `hero_subtitle`                                                       | Home page headline and sentence under it                                                                                                                                                                  |
| `stat_members`, `stat_papers`, `stat_placements`                                    | The three numbers on the home page. Add `stat_members_label` etc. to rename them                                                                                                                          |
| `contact_email`                                                                     | Shown on the Contact page and used for the "report a problem" email                                                                                                                                       |
| `contact_phone`                                                                     | The phone number. **Never hard-code a number in the code**; only this key                                                                                                                                 |
| `instagram_url`, `linkedin_url`                                                     | Social buttons (contact page and footer)                                                                                                                                                                  |
| `report_form_url`, `report_form_file_entry`                                         | Google Form for reporting wrong files, and the form field that receives the file name (looks like `entry.123456789`)                                                                                      |
| `placement_brochure_url`                                                            | Adds a "Placement brochure" button on Placements                                                                                                                                                          |
| `announcement_text`, `announcement_link`                                            | The banner under the home hero (link can be `/archive` or a full address)                                                                                                                                 |
| `footer_text`                                                                       | Extra line in the footer                                                                                                                                                                                  |
| `hero_badge`, `hero_image`, `hero_image_alt`                                        | Home page: the small badge, and the **committee group photo** (home background and About page header: an https link or `people/<file>`) with its plain-text description. Empty: the built-in text / photo |
| `hero_cta1_label`, `hero_cta1_link` (and `cta2`)                                    | Home page buttons. **An empty label hides that button**; an empty link means `/archive` (button 1) or `/team` (2)                                                                                         |
| `about_intro`, `about_objectives`                                                   | About page history text and objectives (one per paragraph). Empty: the built-in text                                                                                                                      |
| `patron_name`, `patron_title`, `patron_photo`, `patron_photo_alt`, `patron_message` | About page patron card. Empty: built-in name and position, an icon instead of a photo, no message                                                                                                         |
| `dept_name`, `dept_established`, `dept_summary`, `dept_vision`, `dept_mission`      | Department page texts (mission: one point per paragraph). Empty: the built-in text                                                                                                                        |
| `contact_address`, `contact_map_url`                                                | Contact page address and map. The map must be a `https://www.google.com/maps/embed?...` link. Empty: built-in                                                                                             |
| `privacy_body`                                                                      | Extra notes after the fixed sections of the Privacy page (dashboard: admins only). Empty: none                                                                                                            |

### Photos

In the `photo` / `image` column use **one** of:

1. A full web address `https://...` to an image.
2. A **Google Drive** share link or file id. The file must be shared "Anyone with the link". The site converts it to a small thumbnail.
3. A file in the website's `public/people/` folder, written as `people/name.webp`.

If a photo is missing or broken, the site shows the person's **initials** instead; it never breaks the page.

**Shrinking photos (option 3):** phone photos are huge (5 MB+). Put the originals in a folder on your computer, then run

```
npm run photos -- path/to/folder
```

It writes small WebP files (max 600 px) to `public/people/` and a list to `data/people-photos.md`. Commit the new files. Only publish photos of people who agreed to it.

### Publishing each tab (once)

For each of the five tabs: **File → Share → Publish to web → choose that tab → "Comma-separated values (.csv)" → Publish**. Copy the address into the matching GitHub secret (section 6).

---

## 4. Running it on your own computer (optional)

```
npm ci
cp .env.example .env     # fill in what you have; everything is optional
npm run dev              # http://localhost:3000
npm run build            # full production build (also runs the data steps)
npm run preview          # serve that build like Cloudflare does: http://localhost:8787
npm run test:data        # parser, Sheet reader, workflow checks, admin server, and the Drive/Sheet code against mocks
npm run test:e2e         # builds with sample data and checks the paper viewer in a phone-sized browser
                         # (needs Chromium: Playwright's, or set CHROME_PATH; see scripts/e2e/archive.e2e.mjs)
```

The admin dashboard runs locally without any Cloudflare account (data is kept in `.wrangler/state`):

```
npm run db:seed:local                              # local database with the SAMPLE rows
npm run db:admin:local -- you@example.com admin    # make yourself an admin (local only)
ADMIN_DEV_EMAIL=you@example.com npm run dev:admin  # http://localhost:8787/admin
```

To try the public alumni form (`/alumni/join`) locally, add Cloudflare's Turnstile **test** keys (never use these on the live site):

```
TURNSTILE_SITE_KEY=1x00000000000000000000AA TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA \
SUBMISSION_SALT=$(openssl rand -hex 32) ADMIN_DEV_EMAIL=you@example.com npm run dev:admin
```

(`2x0000000000000000000000000000000AA` as the secret makes every spam check fail.)

`dev:admin` builds into `.output-dev` with a sign-in shortcut that works only on `localhost`; the real build (`.output`) never contains it, and the deploy check refuses it.

Without any keys the site builds with **sample data** (names like "SAMPLE Student A"). That is fine for development but must never be published; the deploy check (below) refuses it.

---

## 5. Refreshing the live site

The site is rebuilt:

- **every night at 02:00 IST** (20:30 UTC). GitHub always runs scheduled workflows from the repository's default branch, so keep `main` as the default branch;
- **whenever code is pushed to `main`**;
- **on demand**: GitHub → **Actions** → **Build and deploy** → **Run workflow** (choose branch `main`) → **Run workflow**. This is the "Refresh now" button.

How long until an edit shows up:

| You changed     | Appears after                                                                                                                                       |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| A Sheet cell    | Google refreshes the published CSV about every **5 minutes**; then it needs a rebuild (a manual run takes a few minutes, or wait for the night run) |
| A file in Drive | Next rebuild                                                                                                                                        |
| Code            | After merging to `main`                                                                                                                             |

### If scheduled runs stop

GitHub **pauses scheduled workflows after 60 days with no activity** in the repository (you get an email). To restart: GitHub → **Actions** → click **Build and deploy** → **Enable workflow**. Or simply run it manually once, or make any small commit; either counts as activity. If nobody touches the repo for two months, check this first.

### Where to look when a build fails

1. **Actions → the failed run → the red step.** The message says what is wrong.
2. Download the **data-reports** artifact at the bottom of the run page (kept 14 days):
   - `drive-report.md`: what was found in Drive: counts, unparsed file names, unknown subjects, how many files are hidden (counts only), files owned by other accounts (emails masked).
   - `sheet-report.md`: which Sheet rows were skipped and why (empty name, bad link, bad date...).
   - `unsorted.csv`: files that could not be placed.
3. Common causes:
   - **"source: fixture"**: a secret is missing or wrong, so sample data was used. The deploy is refused on purpose.
   - **`SITE_URL` not set**: add the secret.
   - **HTTP 403 from Google**: the API key is wrong/expired, the Drive API is not enabled, or the folder is not shared publicly.
   - **"got a web page, not CSV"** or **"empty response"**: that Sheet tab is not published to the web (or the link is wrong).
   - **"is not set"**: one of the `SHEET_*_CSV` or `GOOGLE_API_KEY` secrets is missing.
   - **"the crawl found 0 files"**: `DRIVE_ROOT_ID` is wrong or the folder is no longer shared.
   - **"less than half of the previous …"**: Drive or a Sheet tab suddenly has less than half the entries of the last
     successful run. This is a safety stop against publishing a half-empty site by accident (a moved folder, a deleted
     tab, a filter left on). Fix the data and run again. If you really deleted that much on purpose: Actions → Build and
     deploy → Run workflow → tick **"Allow a large drop in files or Sheet rows"** → Run. (Locally the same switches are
     `ARCHIVE_ALLOW_SHRINK=1` and `SHEET_ALLOW_SHRINK=1`.)
   - **A folder failing with HTTP 500 after several retries**: a temporary Google problem; run the workflow again later.

The safety checks only become strict on the deploy (`DEPLOY=1`, set by the workflow). On your own computer they print
warnings instead, and a failed download never overwrites the previous data.

---

## 6. Secrets: the full list

Create each in GitHub → **Settings → Secrets and variables → Actions → New repository secret**. Never put these in the code or in chat.
All 12 required secrets are needed for every deploy; the ones marked **Dashboard only** (and the `TURNSTILE_SITE_KEY`
variable) only for the optional features in [docs/OWNERS-START-HERE.md](docs/OWNERS-START-HERE.md) Parts B–D.

| Secret                        | What it is                                                                                                                                               | Where to get it                                                                                                                                                                                                                                               |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GOOGLE_API_KEY`              | Lets the build read the public Drive folder                                                                                                              | Google Cloud Console (log in with the MESAC Google account) → create a project → **APIs & Services → Library → Google Drive API → Enable** → **Credentials → Create credentials → API key**. Then **Restrict key → API restrictions → Google Drive API only** |
| `DRIVE_ROOT_ID`               | Which folder to index                                                                                                                                    | Open the "Mesac-Academics" folder in Drive; the id is the last part of the address (`.../folders/<this part>`)                                                                                                                                                |
| `SHEET_TEAM_CSV`              | Published CSV address of the `team` tab                                                                                                                  | Sheet → Publish to web (section 3)                                                                                                                                                                                                                            |
| `SHEET_ACHIEVEMENTS_CSV`      | same, `achievements` tab                                                                                                                                 | same                                                                                                                                                                                                                                                          |
| `SHEET_PLACEMENTS_CSV`        | same, `placements` tab                                                                                                                                   | same                                                                                                                                                                                                                                                          |
| `SHEET_ALUMNI_CSV`            | same, `alumni` tab                                                                                                                                       | same                                                                                                                                                                                                                                                          |
| `SHEET_SETTINGS_CSV`          | same, `settings` tab                                                                                                                                     | same                                                                                                                                                                                                                                                          |
| `VITE_REPORT_FORM_URL`        | Google Form for "report a problem" (the `report_form_url` key in the Sheet's settings tab overrides it)                                                  | Google Forms → Send → link (`.../viewform`). Leave empty to use an email instead                                                                                                                                                                              |
| `VITE_REPORT_FORM_FILE_ENTRY` | The form field that gets the file name                                                                                                                   | In the form: ⋮ → **Get pre-filled link** → fill that field with `abc` → open the link; the part like `entry.123456789=abc` gives `entry.123456789`                                                                                                            |
| `SITE_URL`                    | The website's public address, no trailing slash                                                                                                          | See "Address of the site" below                                                                                                                                                                                                                               |
| `CLOUDFLARE_API_TOKEN`        | Lets GitHub publish to Cloudflare                                                                                                                        | Cloudflare dashboard → **My Profile → API Tokens → Create Token → "Edit Cloudflare Workers" template**                                                                                                                                                        |
| `CLOUDFLARE_ACCOUNT_ID`       | Your Cloudflare account                                                                                                                                  | Cloudflare dashboard → **Workers & Pages** → Account ID on the right                                                                                                                                                                                          |
| `D1_DATABASE_ID`              | **Dashboard only.** The admin database's id. Setting it switches the dashboard on                                                                        | Cloudflare → Storage & Databases → D1 → `mesac-admin` → Database ID (docs/OWNERS-START-HERE.md Part B)                                                                                                                                                        |
| `R2_BUCKET_NAME`              | **Dashboard only.** Photo storage bucket; leave empty to keep photo upload off                                                                           | `mesac-media` (the bucket you created in R2)                                                                                                                                                                                                                  |
| `CF_ACCESS_TEAM_DOMAIN`       | **Dashboard only.** Your Cloudflare Access team domain                                                                                                   | Zero Trust → Settings → team domain, e.g. `mesac.cloudflareaccess.com`                                                                                                                                                                                        |
| `CF_ACCESS_AUD`               | **Dashboard only.** The Access application's Audience (AUD) tag                                                                                          | Zero Trust → Access → Applications → `MESAC admin` → AUD tag                                                                                                                                                                                                  |
| `ADMIN_BOOTSTRAP_EMAILS`      | **Dashboard only.** First admin email(s), comma-separated; used only while the admin list is empty. Delete after the first deploy                        | Your own email(s)                                                                                                                                                                                                                                             |
| `TURNSTILE_SECRET_KEY`        | **Dashboard only.** Secret key of the Turnstile spam check for the public alumni form                                                                    | Cloudflare → Turnstile → `MESAC alumni form` → Secret Key (docs/OWNERS-START-HERE.md Part C)                                                                                                                                                                  |
| `SUBMISSION_SALT`             | **Dashboard only.** A long random value (at least 32 characters) used to count form submissions per visitor without storing IP addresses                 | Generate one, e.g. `openssl rand -hex 32`; keep it private                                                                                                                                                                                                    |
| `BACKUP_PASSPHRASE`           | **Dashboard only.** Passphrase that encrypts the weekly database backups (at least 20 characters). Without it backups cannot be opened                   | Choose one; keep it in the committee's password manager (OWNERS-START-HERE Part D)                                                                                                                                                                            |
| `PAPERS_REFRESH_TOKEN`        | **Dashboard only.** Fine-grained GitHub token (this repository only, "Actions: read and write", 90 days) for the dashboard's "Refresh papers now" button | GitHub → Settings → Developer settings → Fine-grained tokens (OWNERS-START-HERE Part D)                                                                                                                                                                       |

### Variables

Not secret (the value ends up in the web page). GitHub → **Settings → Secrets and variables → Actions → Variables tab → New repository variable**.

| Variable             | What it is                                                                                                                                                 | Where to get it                                                                                 |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `TURNSTILE_SITE_KEY` | **Dashboard only.** Site Key of the Turnstile spam check; with the two secrets above it switches on the public alumni form (`/alumni/join`)                | Cloudflare → Turnstile → `MESAC alumni form` → Site Key                                         |
| `CSP_MODE`           | Emergency switch only. `off` serves pages without the Content-Security-Policy (if a page breaks because the policy blocks something). Leave unset normally | Type `off`; delete the variable to switch the policy back on (docs/OWNERS-START-HERE.md Part F) |

### Address of the site (`SITE_URL`)

Until you have a custom domain, `SITE_URL` is the Worker's **workers.dev address**: `https://mesac-cusat.<your-subdomain>.workers.dev` (shown in the log of the first successful deploy, and in Cloudflare → Workers & Pages → `mesac-cusat`). **When the domain changes, update the `SITE_URL` secret and run the workflow again**, otherwise canonical links, the sitemap and share previews keep pointing at the old address.

### Rotating the API key

(Do this yearly, or at once if the key was ever shared.)

1. Google Cloud Console → Credentials → **Create credentials → API key** (restrict it to the Drive API).
2. Update the `GOOGLE_API_KEY` secret in GitHub.
3. Run the workflow and confirm it is green.
4. Only then **delete the old key** in Google Cloud.

---

## 7. Hosting on Cloudflare (what was chosen)

- **Workers + static assets** on the free plan. Pages are rendered by the Worker; images, fonts, PDFs and scripts are served as static files.
- Build command: `npm run build`. Output folder: `.output` (`.output/server` is the Worker, `.output/public` the static files). Deploy command: `npx wrangler deploy` (the workflow does this).
- Worker name `mesac-cusat`, compatibility date `2026-11-01`, Node compatibility on. All of this is in `wrangler.jsonc`.
- Security headers are in `public/_headers` (static files) and `src/server.ts` (pages). Scripts, styles and fonts are cached for up to a year or a month; photos and PDFs for a week.
- **First deploy:** add the Cloudflare secrets, then run the workflow on `main`. The Worker is created automatically.
- **Custom domain:** Cloudflare dashboard → Workers & Pages → `mesac-cusat` → Settings → **Domains & Routes → Add**. Then update `SITE_URL`.
- The free plan is enough for this site. Limits to keep an eye on (at the time of writing; check Cloudflare's current pricing page): about 100,000 page requests per day, 20,000 static files, 25 MB per file.

---

## 8. Before the first public launch

Use the **Release checklist** at the end of [docs/OWNERS-START-HERE.md](docs/OWNERS-START-HERE.md).

---

## 9. Good to know

- The site never shows files from `Data Book` or `GATE/Study Material`.
- The font (Plus Jakarta Sans, SIL Open Font License) is stored in `public/fonts`; nothing is loaded from Google Fonts.
- Deleted content (old events, gallery, the old alumni registration form, the old fake admin pages and the unverified faculty list) is still in the Git history if anyone needs it back. The new admin dashboard (section 11) was built from scratch.
- The 3D gear on page transitions loads only when someone clicks to another page; that keeps the first load fast.

---

## 10. First deployment checklist

The step-by-step first deployment is **Part A** of [docs/OWNERS-START-HERE.md](docs/OWNERS-START-HERE.md).

---

## 11. Admin dashboard, alumni form, backups (optional)

Instead of the Google Sheet, committee members can edit team, achievements, placements, alumni and settings at `/admin`
(search, show/hide, ordering, photo upload, activity log). Alumni can add themselves at `/alumni/join` (approved in the
dashboard's **Submissions** screen). The database is backed up weekly, encrypted. Question papers stay in Google Drive.

- **Off by default.** Until the owners set it up, the site works exactly as described above and `/admin` is "page not
  found".
- **Setting it up, backups, restores, the "Refresh papers now" button, rotating keys:**
  [docs/OWNERS-START-HERE.md](docs/OWNERS-START-HERE.md) Parts B–E.
- **How it works and why it is safe:** [docs/ADMIN-ARCHITECTURE.md](docs/ADMIN-ARCHITECTURE.md).
- **Once it is on, edit in the dashboard, not the Sheet:** public pages read the database.
- **Page texts:** the dashboard also edits the hero section, the About page (texts, patron, activity cards), the
  Department page (texts, programs, laboratories), the Contact address and map, and extra Privacy notes, in the
  **Home page / About page / Department page / Contact & privacy** sections. On the first deploy they are filled with
  the text the site shows today (`src/data/page-defaults.json`, copied once, never overwritten). Under each box it says
  what an empty box does. The **Admin login** link at the bottom of the Contact page leads to `/admin` (it appears only
  when the dashboard is on).
- Alumni: nobody is shown without consent (the consent box, or the form's consent wording), and form entries are
  approved only after the reviewer confirms them with the person. Removal requests:
  `/alumni/remove` explains how (by email); act within 48 hours.
