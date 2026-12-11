// The committee group photo (hero_image): which image the home and About pages show, the Sheet rules for the
// setting, and that both pages use the one helper with the alt text as a plain attribute.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { BUILT_IN_GROUP_PHOTO, groupPhoto } from "../../src/lib/group-photo.ts";
import { normalizeSettings } from "../lib/sheet.mjs";
import { settingProblem } from "../lib/validate.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const read = (rel) => readFileSync(REPO + rel, "utf8");
const MEDIA = `/media/${"a".repeat(32)}.webp`;

test("fallback: empty or unusable values show the bundled photo", () => {
  assert.ok(existsSync(`${REPO}public${BUILT_IN_GROUP_PHOTO}`), "built-in photo is bundled");
  for (const v of [
    undefined,
    null,
    "",
    "   ",
    "javascript:alert(1)",
    "//evil.example/x.png",
    "/\\\\evil.example/x.png",
    "data:image/png;base64,AAAA",
    "not a photo",
  ]) {
    assert.deepEqual(
      groupPhoto({ hero_image: v }),
      { src: BUILT_IN_GROUP_PHOTO, alt: "", builtIn: true },
      String(v),
    );
  }
});

test("a set photo is used: uploads, https links, people/ files, Drive links", () => {
  assert.equal(groupPhoto({ hero_image: MEDIA }).src, MEDIA);
  assert.equal(
    groupPhoto({ hero_image: "https://example.org/team.webp" }).src,
    "https://example.org/team.webp",
  );
  assert.equal(
    groupPhoto({ hero_image: "people/committee 2026.webp" }).src,
    "/people/committee%202026.webp",
  );
  assert.match(
    groupPhoto({
      hero_image: "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view",
    }).src,
    /^https:\/\/drive\.google\.com\/thumbnail\?/,
  );
  assert.equal(groupPhoto({ hero_image: MEDIA }).builtIn, false);
});

test("alt text: plain text, trimmed, never changed or interpreted", () => {
  const alt = '  <img src=x onerror=alert(1)> Committee & "advisors"  ';
  assert.equal(groupPhoto({ hero_image: MEDIA, hero_image_alt: alt }).alt, alt.trim());
  assert.equal(groupPhoto({ hero_image: "", hero_image_alt: "Committee" }).alt, "Committee");
  // The pages only ever put it in an alt attribute (React escapes it); never as HTML.
  const home = read("src/routes/index.tsx");
  const about = read("src/routes/about.tsx");
  const hero = read("src/components/PageHero.tsx");
  assert.match(home, /alt=\{photo\.alt\}/);
  assert.match(about, /bgAlt=\{photo\.alt\}/);
  assert.match(hero, /alt=\{bgAlt\}/);
  for (const src of [home, about, hero]) assert.doesNotMatch(src, /dangerouslySetInnerHTML/);
});

test("home and About both read the setting through groupPhoto (no hard-coded photo left)", () => {
  for (const rel of ["src/routes/index.tsx", "src/routes/about.tsx"]) {
    const src = read(rel);
    assert.match(
      src,
      /groupPhoto\(\{\s*hero_image: text\("hero_image"\),\s*hero_image_alt: text\("hero_image_alt"\),?\s*\}\)/,
      rel,
    );
    assert.doesNotMatch(src, /images\/home\/hero\.webp/, rel);
  }
});

test("Sheet settings tab: hero_image takes an https link or a people/ file, nothing else", () => {
  const sheet = (value) =>
    normalizeSettings(`key,value\nhero_image,"${String(value).replace(/"/g, '""')}"\n`);
  assert.equal(
    sheet("https://example.org/team.webp").items.hero_image,
    "https://example.org/team.webp",
  );
  assert.equal(sheet("people/committee.webp").items.hero_image, "/people/committee.webp");
  for (const bad of ["javascript:alert(1)", "//evil.example/x.png", "committee.exe", "<b>x</b>"]) {
    const r = sheet(bad);
    assert.equal(r.items.hero_image, undefined, bad);
    assert.ok(
      r.issues.some((i) => /hero_image/.test(i.message)),
      bad,
    );
    assert.ok(settingProblem("hero_image", bad), bad);
  }
  assert.equal(settingProblem("hero_image_alt", "x".repeat(10)), "");
});

test("dashboard: the Home section names it the committee group photo, with a preview and built-in fallback", () => {
  const labels = read("src/shared/entities.ts");
  assert.match(labels, /label: "Committee group photo"/);
  assert.match(labels, /At the top of the About page|top of the About page/);
  const field = read("src/components/admin/PhotoField.tsx");
  assert.match(field, /"Replace photo"/);
  assert.match(field, /"Remove photo \(use the built-in one\)"/);
  assert.match(field, /The built-in group photo is shown\./);
  assert.match(
    read("src/components/admin/SettingsSection.tsx"),
    /builtIn=\{key === "hero_image" \? BUILT_IN_GROUP_PHOTO : undefined\}/,
  );
});
