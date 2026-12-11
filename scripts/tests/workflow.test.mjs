import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// js-yaml ships with the eslint toolchain; skip (rather than fail) if it is ever not installed.
let yaml = null;
try {
  yaml = (await import("js-yaml")).default;
} catch {
  /* skip below */
}

const file = new URL("../../.github/workflows/deploy.yml", import.meta.url);
const text = readFileSync(file, "utf8");
const doc = yaml ? yaml.load(text) : null;
const opts = { skip: yaml ? false : "js-yaml not installed" };

test("workflow triggers: push to main, manual run and a nightly 20:30 UTC schedule", opts, () => {
  assert.deepEqual(doc.on.push.branches, ["main"]);
  assert.ok("workflow_dispatch" in doc.on);
  assert.deepEqual(doc.on.schedule, [{ cron: "30 20 * * *" }]);
});

test("workflow is least-privilege and never overlaps", opts, () => {
  assert.deepEqual(doc.permissions, { contents: "read" });
  assert.equal(doc.concurrency["cancel-in-progress"], false);
  assert.ok(doc.concurrency.group);
});

test("steps run in order: tests, build, check:deploy, deploy", opts, () => {
  const steps = doc.jobs.deploy.steps;
  const idx = (needle) => steps.findIndex((s) => String(s.run ?? s.uses ?? "").includes(needle));
  const order = [
    idx("npm run test:data"),
    idx("npm run build"),
    idx("npm run check:deploy"),
    idx("cloudflare/wrangler-action"),
  ];
  assert.ok(
    order.every((i) => i >= 0),
    `missing step: ${order}`,
  );
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
  );
  assert.equal(
    steps.some((s) => String(s.run ?? "").includes("data:all")),
    false,
  );
  assert.equal(steps[idx("npm run check:deploy")].env.DEPLOY, "1");
  // The data guards run during the build, which regenerates the reports read by check:deploy.
  assert.equal(steps[idx("npm run build")].env.DEPLOY, "1");
});

test("the data reports are uploaded even when a step fails", opts, () => {
  const step = doc.jobs.deploy.steps.find((s) =>
    String(s.uses ?? "").startsWith("actions/upload-artifact"),
  );
  assert.ok(step, "no upload-artifact step");
  assert.equal(step.if, "always()");
});

/** Every action is pinned to a full commit SHA, with the release tag as a comment. */
const shaPinned = (uses) => /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/.test(uses);

test("every action is pinned to a full commit SHA with its release tag", opts, () => {
  for (const s of doc.jobs.deploy.steps) if (s.uses) assert.ok(shaPinned(s.uses), s.uses);
  for (const line of text.split("\n").filter((l) => /^\s*uses:/.test(l)))
    assert.match(line, /@[0-9a-f]{40} # v\d+\.\d+\.\d+$/, line);
});

test("wrangler is never downloaded at run time (devDependency, npx --no-install)", () => {
  const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.devDependencies.wrangler, "4.166.0");
  const lock = JSON.parse(
    readFileSync(new URL("../../package-lock.json", import.meta.url), "utf8"),
  );
  assert.equal(lock.packages["node_modules/wrangler"].version, "4.166.0");
  const scripts = [
    "bootstrap-admins",
    "seed-page-content",
    "upload-worker-secrets",
    "backup-d1",
    "local-d1",
    "dev-admin",
  ].map((n) => readFileSync(new URL(`../${n}.mjs`, import.meta.url), "utf8"));
  for (const src of [...scripts, JSON.stringify(pkg.scripts), text]) {
    assert.doesNotMatch(src, /npx\s+--yes|"--yes"|wrangler@\d/, "no on-the-fly wrangler download");
  }
  for (const src of scripts) assert.match(src, /"--no-install",\s*"wrangler"/);
});

test("the workflow only reads the documented secrets", opts, () => {
  const used = [...text.matchAll(/secrets\.([A-Z0-9_]+)/g)].map((m) => m[1]);
  const allowed = new Set([
    "GOOGLE_API_KEY",
    "DRIVE_ROOT_ID",
    "SHEET_TEAM_CSV",
    "SHEET_ACHIEVEMENTS_CSV",
    "SHEET_PLACEMENTS_CSV",
    "SHEET_ALUMNI_CSV",
    "SHEET_SETTINGS_CSV",
    "VITE_REPORT_FORM_URL",
    "VITE_REPORT_FORM_FILE_ENTRY",
    "SITE_URL",
    "CLOUDFLARE_API_TOKEN",
    "CLOUDFLARE_ACCOUNT_ID",
    "D1_DATABASE_ID",
    "R2_BUCKET_NAME",
    "CF_ACCESS_TEAM_DOMAIN",
    "CF_ACCESS_AUD",
    "ADMIN_BOOTSTRAP_EMAILS",
    "TURNSTILE_SECRET_KEY",
    "SUBMISSION_SALT",
    "PAPERS_REFRESH_TOKEN",
  ]);
  for (const name of used) assert.ok(allowed.has(name), `unexpected secret ${name}`);
  assert.equal(new Set(used).size >= 20, true);
});

test("no risky triggers, no secret echo, no untrusted input in run scripts", opts, () => {
  assert.ok(!("pull_request_target" in doc.on) && !("pull_request" in doc.on));
  for (const s of doc.jobs.deploy.steps) {
    const script = String(s.run ?? "");
    assert.doesNotMatch(script, /\$\{\{\s*(secrets|github\.event)\./, s.name);
    assert.doesNotMatch(script, /\b(echo|printf)\b.*\$\{?[A-Z_]*(KEY|TOKEN|SECRET)/, s.name);
  }
});

test("guards compare against the last good run, restored before the build", opts, () => {
  const steps = doc.jobs.deploy.steps;
  const restore = steps.findIndex(
    (s) =>
      String(s.uses ?? "").startsWith("actions/cache") &&
      String(s.with?.key ?? "").startsWith("last-good-data-"),
  );
  const build = steps.findIndex((s) => String(s.run ?? "").includes("npm run build"));
  assert.ok(restore >= 0 && restore < build, "snapshot must be restored before the build");
  assert.match(steps[restore].with.path, /data\/drive-files\.json/);
  for (const tab of ["team", "achievements", "placements", "alumni", "settings"]) {
    assert.ok(steps[restore].with.path.includes(`src/data/generated/${tab}.json`), tab);
    assert.ok(`SHEET_${tab.toUpperCase()}_CSV` in steps[build].env, tab);
  }
  assert.ok("allow_shrink" in doc.on.workflow_dispatch.inputs);
  assert.match(String(steps[build].env.ARCHIVE_ALLOW_SHRINK), /inputs\.allow_shrink/);
});

test("the job only deploys from main", opts, () => {
  assert.match(doc.jobs.deploy.if, /refs\/heads\/main/);
});

test("HANDOVER lists exactly the secrets and variables the workflow reads", () => {
  const handover = readFileSync(new URL("../../HANDOVER.md", import.meta.url), "utf8");
  const section = handover.split("## 6. Secrets")[1];
  const secretsTable = section.split("### Variables")[0];
  const varsTable = section.split("### Variables")[1].split("### Address of the site")[0];
  const rows = [...secretsTable.matchAll(/^\| `([A-Z0-9_]+)`(.*)$/gm)];
  const listed = rows.map((m) => m[1]);
  const backupText = readFileSync(
    new URL("../../.github/workflows/backup.yml", import.meta.url),
    "utf8",
  );
  const used = new Set(
    [...(text + backupText).matchAll(/secrets\.([A-Z0-9_]+)/g)].map((m) => m[1]),
  );
  assert.deepEqual(listed.sort(), [...used].sort());
  const dashboardOnly = rows.filter((m) => /Dashboard only/.test(m[2])).map((m) => m[1]);
  assert.deepEqual(
    dashboardOnly.sort(),
    [
      "ADMIN_BOOTSTRAP_EMAILS",
      "CF_ACCESS_AUD",
      "CF_ACCESS_TEAM_DOMAIN",
      "D1_DATABASE_ID",
      "R2_BUCKET_NAME",
      "BACKUP_PASSPHRASE",
      "PAPERS_REFRESH_TOKEN",
      "SUBMISSION_SALT",
      "TURNSTILE_SECRET_KEY",
    ].sort(),
  );
  assert.match(handover, new RegExp(`All ${used.size - dashboardOnly.length} required secrets`));
  const vars = [...varsTable.matchAll(/^\| `([A-Z0-9_]+)`/gm)].map((m) => m[1]);
  const usedVars = new Set([...text.matchAll(/vars\.([A-Z0-9_]+)/g)].map((m) => m[1]));
  assert.deepEqual(vars.sort(), [...usedVars].sort());
  assert.deepEqual([...usedVars].sort(), ["CSP_MODE", "TURNSTILE_SITE_KEY"]);
});

test(
  "optional features: checked first; database and alumni-form steps gated, ordered, secret-safe",
  opts,
  () => {
    const steps = doc.jobs.deploy.steps;
    const find = (pred) => steps.findIndex(pred);
    const tests = find((s) => String(s.run ?? "").includes("npm run test:data"));
    const features = find((s) => s.id === "features");
    const build = find((s) => String(s.run ?? "").includes("npm run build"));
    const check = find((s) => String(s.run ?? "").includes("npm run check:deploy"));
    const migrate = find((s) =>
      /d1 migrations apply DB --remote/.test(String(s.with?.command ?? "")),
    );
    const bootstrap = find((s) => String(s.run ?? "").includes("scripts/bootstrap-admins.mjs"));
    const pageSeed = find((s) => String(s.run ?? "").includes("scripts/seed-page-content.mjs"));
    const deploy = find((s) => s.with?.command === "deploy");
    const secrets = find((s) => String(s.run ?? "").includes("scripts/upload-worker-secrets.mjs"));
    const upload = steps[secrets];
    const order = [tests, features, build, check, migrate, bootstrap, pageSeed, deploy, secrets];
    assert.ok(
      order.every((i) => i >= 0),
      String(order),
    );
    assert.deepEqual(
      order,
      [...order].sort((a, b) => a - b),
    );
    assert.equal(steps[features].run.trim(), "node scripts/check-features.mjs");
    for (const i of [migrate, bootstrap, pageSeed])
      assert.equal(steps[i].if, "steps.features.outputs.d1 == 'true'");
    assert.equal(
      upload.if,
      "steps.features.outputs.submissions == 'true' || steps.features.outputs.refresh == 'true'",
    );
    assert.equal(upload.env.UPLOAD_SUBMISSIONS, "${{ steps.features.outputs.submissions }}");
    assert.equal(upload.env.UPLOAD_REFRESH, "${{ steps.features.outputs.refresh }}");
    assert.match(upload.env.PAPERS_REFRESH_TOKEN, /secrets\.PAPERS_REFRESH_TOKEN/);
    assert.match(steps[features].env.PAPERS_REFRESH_TOKEN, /secrets\.PAPERS_REFRESH_TOKEN/);
    assert.ok(!("PAPERS_REFRESH_TOKEN" in steps[build].env), "the token must not reach the build");
    assert.equal(steps[build].env.REFRESH_REPO, "${{ github.repository }}");
    assert.equal(steps[build].env.REFRESH_WORKFLOW_FILE, "deploy.yml");
    assert.match(steps[migrate].uses, /^cloudflare\/wrangler-action@[0-9a-f]{40}$/);
    assert.equal(steps[migrate].with.wranglerVersion, steps[deploy].with.wranglerVersion);
    assert.match(steps[migrate].with.command, /--config \.output\/server\/wrangler\.json/);
    // Secret values reach scripts only through env, never pasted into a shell command.
    assert.equal(steps[bootstrap].run.trim(), "node scripts/bootstrap-admins.mjs");
    assert.equal(steps[pageSeed].run.trim(), "node scripts/seed-page-content.mjs");
    assert.equal(steps[secrets].run.trim(), "node scripts/upload-worker-secrets.mjs");
    assert.match(steps[bootstrap].env.ADMIN_BOOTSTRAP_EMAILS, /secrets\.ADMIN_BOOTSTRAP_EMAILS/);
    for (const k of ["TURNSTILE_SECRET_KEY", "SUBMISSION_SALT"]) {
      assert.match(steps[secrets].env[k], new RegExp(`secrets\\.${k}`));
      assert.match(steps[features].env[k], new RegExp(`secrets\\.${k}`));
      assert.ok(!(k in steps[build].env), `${k} must not reach the build`);
    }
    assert.match(steps[build].env.TURNSTILE_SITE_KEY, /vars\.TURNSTILE_SITE_KEY/);
    for (const k of ["D1_DATABASE_ID", "R2_BUCKET_NAME", "CF_ACCESS_TEAM_DOMAIN", "CF_ACCESS_AUD"])
      assert.ok(k in steps[build].env, k);
    assert.ok("D1_DATABASE_ID" in steps[check].env);
    assert.deepEqual(doc.permissions, { contents: "read" });
  },
);
