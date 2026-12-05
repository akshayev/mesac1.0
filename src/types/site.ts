/** Shapes of the Google-Sheet-driven content (src/data/generated/*.json, built by scripts/sheet-sync.mjs). */

export interface TeamPerson {
  name: string;
  role: string;
  group: string;
  photo: string; // "" -> show initials
  linkedin: string;
  email: string;
  order: number | null;
}

export interface AchievementEntry {
  title: string;
  date: string | null; // YYYY-MM-DD
  category: string;
  description: string;
  image: string;
  link: string;
  order: number | null;
}

export interface PlacementEntry {
  name: string;
  company: string;
  role: string;
  batch: string;
  photo: string;
  linkedin: string;
  order: number | null;
}

/** Only people who gave consent are in the snapshot. Empty string -> not shown. */
export interface AlumniEntry {
  name: string;
  batch: string;
  department: string;
  currentRole: string;
  company: string;
  location: string;
  photo: string; // "" -> show initials
  linkedin: string; // https only
  email: string;
  phone: string; // "+<country code><number>"
  helpWith: string[];
  order: number | null;
}

/**
 * Raw key/value pairs from the settings tab (only known keys). Values are non-empty, except a button label
 * (KEEP_EMPTY_SETTINGS) that was cleared on purpose to hide the button.
 */
export type SettingsValues = Partial<Record<string, string>>;

/**
 * Page lists edited only in the admin dashboard (D1). Without the database, the pages show the built-in
 * lists in src/data/page-defaults.json.
 */
export interface ActivityCard {
  title: string;
  description: string;
  icon: string; // one of ACTIVITY_ICONS (src/shared/entities.ts)
  image: string; // "" -> show the icon
  order: number | null;
}

export interface ProgramEntry {
  name: string;
  degree: string;
  duration: string;
  intake: string;
  description: string;
  order: number | null;
}

export interface LabEntry {
  name: string;
  description: string;
  image: string;
  order: number | null;
}
