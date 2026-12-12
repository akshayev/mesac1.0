# MESAC Website

The public website of the **Mechanical Engineering Students' Association (MESAC)**, School of Engineering, Cochin University of Science and Technology (CUSAT).

Its main feature is a **question-paper archive** that students can search, preview and download. It also shows the team, achievements, placements, alumni, the mechanical department, a GPA calculator and contact details.

## Where to start

| You are...                                      | Read                                                             |
| ----------------------------------------------- | ---------------------------------------------------------------- |
| An **owner** (holds Google, Cloudflare, GitHub) | [docs/OWNERS-START-HERE.md](docs/OWNERS-START-HERE.md)           |
| A committee member editing content              | [HANDOVER.md](HANDOVER.md)                                       |
| A developer who wants the technical design      | [docs/ADMIN-ARCHITECTURE.md](docs/ADMIN-ARCHITECTURE.md)         |
| Setting up Cloudflare and deploying             | [docs/OWNER-DEPLOYMENT-GUIDE.md](docs/OWNER-DEPLOYMENT-GUIDE.md) |

## What is on the site

| Page                                                               | Route                                                                  | Content comes from                                 |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------- | -------------------------------------------------- |
| Home                                                               | `/`                                                                    | Google Sheet `settings` tab (or the dashboard)     |
| Question-paper archive                                             | `/archive`, `/archive/<id>`                                            | Google Drive folder "Mesac-Academics"              |
| Team                                                               | `/team`, `/about-mesac/team`                                           | Google Sheet `team` tab (or the dashboard)         |
| Achievements                                                       | `/achievements`                                                        | Google Sheet `achievements` tab (or the dashboard) |
| Placements                                                         | `/placements`                                                          | Google Sheet `placements` tab (or the dashboard)   |
| Alumni Connect                                                     | `/alumni`                                                              | Google Sheet `alumni` tab (or the dashboard)       |
| Alumni join / remove                                               | `/alumni/join`, `/alumni/remove`                                       | Optional, needs the database (see below)           |
| Mechanical Dept, Academy (GPA calculator), About, Contact, Privacy | `/mechanical-dept`, `/academy`, `/about-mesac`, `/contact`, `/privacy` | Static pages in the code                           |
| Admin dashboard                                                    | `/admin`                                                               | Optional, off until the owners switch it on        |

`/downloads` is an old address and redirects to `/archive`.

**Archive viewer.** Papers open in a built-in PDF viewer (PDF.js, loaded only when a student taps a paper), with the Drive preview and a plain link as fallbacks, readable download file names, and clear messages for restricted or unavailable files. Files under `Data Book` and `GATE/Study Material` are hidden on purpose (copyright); see HANDOVER.md section 2.

**Not part of the site.** The events and gallery pages from the original proposal were removed. There are no visitor accounts, and the public pages store nothing about visitors (see `/privacy`).

## Three levels, switched on by settings

Each level is turned on by configuration, never by editing code:

1. **Sheet mode (the base).** Content comes from Google Drive and one Google Sheet. No database. This is the simplest setup.
2. **Admin dashboard (optional).** Approved committee members edit team, achievements, placements, alumni and settings at `/admin` instead of the Sheet. Uses a Cloudflare D1 database.
3. **Alumni form (optional).** Alumni add themselves at `/alumni/join`; entries wait for approval in the dashboard.

Owners set these up with [docs/OWNERS-START-HERE.md](docs/OWNERS-START-HERE.md).

## Tech stack

- **Framework:** React 19 + TanStack Start (Router and Query), TypeScript
- **Build:** Vite
- **Styling:** Tailwind CSS 4, MESAC brand colours and typeface
- **Hosting:** Cloudflare Workers (free plan), Worker name `mesac-cusat`; optional Cloudflare D1 database for the dashboard
- **Content sources:** Google Drive API (archive), Google Sheets (everything else)
- **Automation:** GitHub Actions
- **Other libraries:** `pdfjs-dist` (PDF viewer), GSAP and Lenis (motion), three.js, lucide-react (icons)

## How publishing works

Content edits in Drive or the Sheet need no code change; the site is rebuilt from them.

- `.github/workflows/deploy.yml` builds and deploys **every night**, and after every change to `main`.
- `.github/workflows/backup.yml` backs up the database **weekly** (only matters when the dashboard is on).
- The build indexes the Drive folder (`npm run data:archive`), syncs the Sheet (`npm run data:sheet`), generates the SEO files and copies the PDF.js assets.
- A deploy **fails on purpose** if more than 25% of the visible papers cannot be reached, or none can, so a broken Drive share never goes live silently. See `drive-report.md` from the run.

## Running the project locally

You need **Node.js 24** (the version CI uses).

```bash
npm install
npm run dev          # dev server on http://localhost:3000
```

| Command                 | What it does                                                     |
| ----------------------- | ---------------------------------------------------------------- |
| `npm run build`         | Production build (also refreshes Drive/Sheet data and SEO files) |
| `npm run lint`          | ESLint                                                           |
| `npm run format`        | Prettier                                                         |
| `npm run test:data`     | Unit tests for the data scripts                                  |
| `npm run test:e2e`      | Playwright test of the archive viewer at phone width (390 px)    |
| `npm run check:deploy`  | Checks the deploy settings before publishing                     |
| `npm run data:archive`  | Re-index the Drive folder only                                   |
| `npm run data:sheet`    | Re-sync the Google Sheet only                                    |
| `npm run photos`        | Compress photos for the site                                     |

The build needs Google access settings (a Drive folder id and an API key). Copy `.env.example` to `.env` and fill it in; the variables are explained in [docs/OWNERS-START-HERE.md](docs/OWNERS-START-HERE.md). **Never commit keys, passwords or personal data.**

## Repository layout

```
src/routes/     One file per page (see src/routes/README.md)
src/components/ Shared UI
src/data/       Subjects list, archive overrides, page defaults, SEO text, generated data
scripts/        Build-time tools: Drive index, Sheet sync, backups, checks, tests
migrations/     Database schema for the optional dashboard
docs/           Owner guides and the technical architecture
public/         Logo, fonts, images, headers
```

## Branches

- `main` is the live site and should always build.
- The organisation repository is `mesac26/mesac1.0`; developers keep their own forks. Work happens on a feature branch and goes into `main` through a pull request.

## Status

| Area                                                             | Status                            |
| ---------------------------------------------------------------- | --------------------------------- |
| Question-paper archive with built-in viewer                      | Done                              |
| Team, achievements, placements, alumni (Sheet)                   | Done                              |
| Mechanical Dept, Academy/GPA calculator, About, Contact, Privacy | Done                              |
| Admin dashboard and alumni form                                  | Built; off until owners enable it |
| Nightly deploy and weekly backup                                 | Done                              |
| Events and gallery                                               | Removed from scope                |
| Owner setup (Google, Cloudflare, GitHub secrets)                 | Owners follow OWNERS-START-HERE   |

Before merging: run `npm run lint`, `npm run test:data` and `npm run build`, and open a few papers on a real phone ("Test the papers like a student" in HANDOVER.md).
