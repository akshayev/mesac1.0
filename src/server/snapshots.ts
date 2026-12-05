/**
 * The committed Google Sheet snapshots (src/data/generated/*.json, written by scripts/sheet-sync.mjs), plus
 * the built-in page lists (src/data/page-defaults.json), which only the admin dashboard edits.
 * Server-only: public pages get them through getPublicContent, so the snapshots (and their validation
 * notes) are not bundled into the browser code.
 */
import team from "../data/generated/team.json" with { type: "json" };
import achievements from "../data/generated/achievements.json" with { type: "json" };
import placements from "../data/generated/placements.json" with { type: "json" };
import alumni from "../data/generated/alumni.json" with { type: "json" };
import settings from "../data/generated/settings.json" with { type: "json" };
import pageDefaults from "../data/page-defaults.json" with { type: "json" };
import type {
  AchievementEntry,
  ActivityCard,
  AlumniEntry,
  LabEntry,
  ProgramEntry,
  PlacementEntry,
  SettingsValues,
  TeamPerson,
} from "../types/site.ts";

const withOrder = <T extends object>(items: T[]) => items.map((it, i) => ({ ...it, order: i + 1 }));

export const SNAPSHOTS = {
  team: team.items as TeamPerson[],
  achievements: achievements.items as AchievementEntry[],
  placements: placements.items as PlacementEntry[],
  alumni: alumni.items as AlumniEntry[],
  settings: settings.items as SettingsValues,
  // Not in the Sheet: without the admin database the pages show the built-in lists.
  activities: withOrder(pageDefaults.activities) as ActivityCard[],
  programs: withOrder(pageDefaults.programs) as ProgramEntry[],
  labs: withOrder(pageDefaults.labs) as LabEntry[],
};
