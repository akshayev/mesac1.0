// Editable page content (hero, About, Department, Contact, Privacy): the setting validators, the one-time
// seed of the built-in content, and the plain-text rendering of long texts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { migratedDb } from "./d1-shim.mjs";
import {
  ADMIN_ONLY_SETTINGS,
  KEEP_EMPTY_SETTINGS,
  mapEmbedUrl,
  SETTING_KEYS,
  settingMax,
  settingProblem,
  settingValue,
} from "../lib/validate.mjs";
import { normalizeSettings } from "../lib/sheet.mjs";
import { checkDefaults, PAGE_SEED_MARKER, pageSeedSql } from "../lib/page-seed.mjs";
import { listPublic, readSettings } from "../../src/server/db.ts";
import { SETTING_LABELS } from "../../src/shared/entities.ts";
import { Paragraphs, splitParagraphs } from "../../src/components/Paragraphs.ts";
import defaults from "../../src/data/page-defaults.json" with { type: "json" };

const MAP =
  "https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3928.98!2d76.32!3d10.03!5e0!3m2!1sen!2sin";

test("map embed: only https://www.google.com/maps/embed is accepted", () => {
  assert.equal(mapEmbedUrl(MAP), new URL(MAP).toString());
  assert.equal(mapEmbedUrl(`  ${MAP}  `), new URL(MAP).toString());
  for (const bad of [
    "http://www.google.com/maps/embed?pb=1", // not https
    "https://www.google.com.evil.com/maps/embed?pb=1", // lookalike host
    "https://evil.com/www.google.com/maps/embed",
    "https://evil.com/?u=https://www.google.com/maps/embed",
    "https://google.com/maps/embed?pb=1", // not exactly www.google.com
    "https://maps.google.com/maps/embed?pb=1",
    "https://www.google.com/maps/embedx?pb=1",
    "https://www.google.com/maps/embed/../../search?q=1",
    "https://www.google.com/maps?q=cusat", // a normal Maps link, not an embed
    "https://user:pw@www.google.com/maps/embed?pb=1", // credentials
    "https://www.google.com@evil.com/maps/embed",
    "https://www.google.com:8443/maps/embed?pb=1", // port
    "javascript:alert(1)//https://www.google.com/maps/embed",
    "data:text/html,<script>alert(1)</script>",
    "//www.google.com/maps/embed?pb=1",
    "www.google.com/maps/embed?pb=1",
    "",
  ])
    assert.equal(mapEmbedUrl(bad), "", bad);
  assert.match(settingProblem("contact_map_url", "https://evil.com/maps/embed"), /Google Maps/);
  assert.equal(settingProblem("contact_map_url", MAP), "");
});

test("every setting has a dashboard label with a group and says what an empty box does", () => {
  for (const key of Object.keys(SETTING_KEYS)) {
    const meta = SETTING_LABELS[key];
    assert.ok(meta, `${key} has no label`);
    assert.ok(["home", "about", "department", "contact", "general"].includes(meta.group), key);
  }
  for (const key of Object.keys(defaults.settings)) {
    const help = SETTING_LABELS[key].help ?? "";
    assert.match(help, /Empty/, `${key}: help must say what empty means`);
  }
  for (const key of KEEP_EMPTY_SETTINGS) assert.match(SETTING_LABELS[key].help, /hidden/, key);
  assert.deepEqual([...ADMIN_ONLY_SETTINGS], ["privacy_body"]);
  assert.match(SETTING_LABELS.privacy_body.help, /Only admins/);
});

test("length caps: 500 for one line, 2000 for long texts, 6000 for privacy_body", () => {
  assert.equal(settingMax("hero_badge"), 500);
  assert.equal(settingMax("about_intro"), 2000);
  assert.equal(settingMax("dept_mission"), 2000);
  assert.equal(settingMax("privacy_body"), 6000);
  assert.equal(settingProblem("about_intro", "a".repeat(2000)), "");
  assert.match(settingProblem("about_intro", "a".repeat(2001)), /at most 2000/);
  assert.equal(settingProblem("privacy_body", "a".repeat(6000)), "");
  assert.match(settingProblem("privacy_body", "a".repeat(6001)), /at most 6000/);
});

test("photo and link settings use the shared validators", () => {
  assert.equal(settingProblem("hero_image", "/media/" + "a".repeat(32) + ".webp"), "");
  assert.match(settingProblem("hero_image", "javascript:alert(1)"), /image/);
  assert.equal(settingValue("patron_photo", "people/sreejith.webp"), "/people/sreejith.webp");
  assert.equal(settingProblem("hero_cta1_link", "/archive"), "");
  for (const bad of ["javascript:alert(1)", "//evil.com", "/\\evil.com", "http://x.com"])
    assert.ok(settingProblem("hero_cta1_link", bad), bad);
});

test("Sheet settings: an empty button label row hides the button; other empty rows are skipped", () => {
  const csv = [
    "key,value",
    "hero_cta1_label,",
    "hero_badge,",
    'about_intro,"First paragraph.\n\nSecond paragraph."',
    "contact_map_url,https://evil.com/maps/embed",
  ].join("\n");
  const { items, issues } = normalizeSettings(csv);
  assert.equal(items.hero_cta1_label, "");
  assert.ok(!("hero_badge" in items));
  assert.equal(items.about_intro, "First paragraph.\n\nSecond paragraph.");
  assert.ok(!("contact_map_url" in items));
  assert.ok(issues.some((i) => /contact_map_url/.test(i.message)));
});

// ---------------------------------------------------------------------------------------------------------
// Seed

const snapshot = (db) =>
  JSON.stringify(
    ["settings", "activities", "programs", "labs"].map((t) =>
      db.sqlite.prepare(`SELECT * FROM ${t} ORDER BY 1`).all(),
    ),
  );

test("the built-in content passes the dashboard's own checks", () => {
  checkDefaults();
  for (const a of defaults.activities) assert.ok(a.icon);
});

test("seed fills an empty database with the built-in content, once", async () => {
  const db = migratedDb();
  db.exec(pageSeedSql({ now: "2026-12-01T00:00:00.000Z" }));
  const settings = await readSettings(db);
  for (const [k, v] of Object.entries(defaults.settings)) assert.equal(settings[k], v, k);
  assert.ok(!(PAGE_SEED_MARKER in settings), "the marker is not a public setting");
  assert.deepEqual(
    (await listPublic(db, "labs")).map((l) => l.name),
    defaults.labs.map((l) => l.name),
  );
  assert.equal((await listPublic(db, "programs")).length, defaults.programs.length);
  assert.equal((await listPublic(db, "activities"))[1].icon, "book");

  const before = snapshot(db);
  db.exec(pageSeedSql({ now: "2026-12-09T00:00:00.000Z" }));
  assert.equal(snapshot(db), before, "a second run changes nothing");
});

test("seed never overwrites: existing keys and non-empty tables are left alone", async () => {
  const db = migratedDb();
  const at = "2026-11-01T00:00:00.000Z";
  db.sqlite
    .prepare("INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)")
    .run("hero_badge", "Edited badge", at, "editor@example.com");
  db.sqlite
    .prepare("INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)")
    .run("hero_cta1_label", "", at, "editor@example.com");
  db.sqlite
    .prepare(
      "INSERT INTO labs (id, name, description, image, visible, sort_order, created_at, updated_at, updated_by) VALUES (?, ?, '', '', 1, 1, ?, ?, ?)",
    )
    .run("f".repeat(32), "Only lab", at, at, "editor@example.com");
  db.exec(pageSeedSql());
  const settings = await readSettings(db);
  assert.equal(settings.hero_badge, "Edited badge");
  assert.equal(settings.hero_cta1_label, "", "a hidden button stays hidden");
  assert.equal(settings.dept_name, defaults.settings.dept_name, "missing keys are filled");
  assert.deepEqual(
    (await listPublic(db, "labs")).map((l) => l.name),
    ["Only lab"],
  );
  assert.equal((await listPublic(db, "programs")).length, defaults.programs.length);
});

test("after the first run, a cleared text or an emptied list is not refilled", async () => {
  const db = migratedDb();
  db.exec(pageSeedSql());
  db.exec("DELETE FROM labs; DELETE FROM settings WHERE key = 'about_intro';");
  const before = snapshot(db);
  db.exec(pageSeedSql());
  assert.equal(snapshot(db), before);
});

test("seed SQL quotes hostile values", () => {
  const data = structuredClone(defaults);
  data.settings.hero_badge = "x'); DROP TABLE settings; --";
  data.labs = [{ name: "Lab'); DROP TABLE labs; --", description: "", image: "" }];
  const db = migratedDb();
  db.exec(pageSeedSql({ data }));
  assert.equal(
    db.sqlite.prepare("SELECT value FROM settings WHERE key = 'hero_badge'").get().value,
    data.settings.hero_badge,
  );
  assert.equal(db.sqlite.prepare("SELECT name FROM labs").get().name, data.labs[0].name);
});

// ---------------------------------------------------------------------------------------------------------
// Long texts render as plain paragraphs

test("long texts split on blank lines into paragraphs", () => {
  assert.deepEqual(splitParagraphs("  One.\nstill one.\n\n\n  Two.  \n \n"), [
    "One.\nstill one.",
    "Two.",
  ]);
  assert.deepEqual(splitParagraphs(""), []);
  assert.deepEqual(splitParagraphs(undefined), []);
});

test("long texts stay inert: HTML, scripts and javascript: links are shown as text", () => {
  const evil = [
    "<script>alert(1)</script>",
    '<img src=x onerror="alert(1)">',
    '[click](javascript:alert(1)) **bold** <a href="javascript:alert(1)">x</a>',
  ].join("\n\n");
  const html = renderToStaticMarkup(createElement(Paragraphs, { text: evil, className: "p" }));
  // The only markup is the three <p> wrappers; everything inside is escaped text.
  const inner = html.replace(/<p class="whitespace-pre-line p">|<\/p>/g, "");
  assert.doesNotMatch(inner, /[<>"]/, "no raw tag or attribute survives");
  assert.match(inner, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /\[click\]\(javascript:alert\(1\)\) \*\*bold\*\*/);
  assert.equal((html.match(/<p /g) ?? []).length, 3);
});
