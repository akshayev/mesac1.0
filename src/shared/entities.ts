/**
 * The content the admin dashboard edits, described once and used by both the server (validation, SQL
 * mapping) and the dashboard (forms, lists). Field names are the ones the public pages already use.
 * No Node, browser or Vite APIs here: the Node tests import this file directly.
 */

export type FieldKind =
  | "text" // one line, max `max` characters
  | "longtext" // several lines
  | "url" // http(s) link
  | "linkedin" // https link on linkedin.com
  | "email" // one email address, safe inside mailto:
  | "phone" // digits, spaces, dashes, leading +; 10-digit Indian numbers become +91...
  | "photo" // uploaded photo (/media/...), https image, Drive link or people/x.webp
  | "date" // YYYY-MM-DD (also DD/MM/YYYY, "14 Mar 2026")
  | "list" // semicolon list
  | "choice"; // one of `options`

export interface FieldDef {
  name: string;
  label: string;
  kind: FieldKind;
  required?: boolean;
  max?: number;
  help?: string;
  placeholder?: string;
  /** kind "choice": the allowed values, with the label shown in the dashboard. */
  options?: Array<{ value: string; label: string }>;
}

export type EntityName =
  "team" | "achievements" | "placements" | "alumni" | "activities" | "programs" | "labs";

export interface EntityDef {
  name: EntityName;
  /** Section title in the dashboard. */
  title: string;
  /** One item, for buttons: "Add team member". */
  singular: string;
  /** The field shown as the row's main text. */
  labelField: string;
  /** Secondary text in the list. */
  detailFields: string[];
  fields: FieldDef[];
  /** The photo field, if the entity has one (unused-photo cleanup, list thumbnails). */
  photoField?: string;
  /**
   * False for alumni: their names and contacts never go into the activity log, even as a label.
   * The other entities are already public, so their name/title is a useful, harmless label.
   */
  auditLabel: boolean;
}

/** Icons an About-page activity card can use (the page maps each value to a lucide icon). */
export const ACTIVITY_ICONS = [
  { value: "sparkles", label: "Sparkles" },
  { value: "wrench", label: "Wrench" },
  { value: "book", label: "Book" },
  { value: "graduation", label: "Graduation cap" },
  { value: "users", label: "People" },
  { value: "target", label: "Target" },
  { value: "trophy", label: "Trophy" },
  { value: "lightbulb", label: "Light bulb" },
  { value: "calendar", label: "Calendar" },
  { value: "cpu", label: "Chip" },
];

export const ENTITIES: Record<EntityName, EntityDef> = {
  team: {
    name: "team",
    photoField: "photo",
    title: "Team",
    singular: "team member",
    labelField: "name",
    detailFields: ["role", "group"],
    auditLabel: true,
    fields: [
      { name: "name", label: "Name", kind: "text", required: true, max: 120 },
      {
        name: "role",
        label: "Role",
        kind: "text",
        max: 120,
        placeholder: "e.g. General Secretary",
      },
      {
        name: "group",
        label: "Group",
        kind: "text",
        max: 80,
        help: "Heading on the Team page, e.g. Core Committee. Empty means Team.",
      },
      { name: "photo", label: "Photo", kind: "photo" },
      { name: "linkedin", label: "LinkedIn", kind: "url", help: "Full https:// address." },
      {
        name: "email",
        label: "Public email",
        kind: "email",
        help: "Shown on the site. Leave empty unless the person agrees.",
      },
    ],
  },
  achievements: {
    name: "achievements",
    photoField: "image",
    title: "Achievements",
    singular: "achievement",
    labelField: "title",
    detailFields: ["date", "category"],
    auditLabel: true,
    fields: [
      { name: "title", label: "Title", kind: "text", required: true, max: 200 },
      { name: "date", label: "Date", kind: "date", help: "YYYY-MM-DD, or leave empty." },
      { name: "category", label: "Category", kind: "text", max: 80 },
      { name: "description", label: "Description", kind: "longtext", max: 4000 },
      { name: "image", label: "Image", kind: "photo" },
      { name: "link", label: "Link", kind: "url", help: "Shows a “Read more” button." },
    ],
  },
  placements: {
    name: "placements",
    photoField: "photo",
    title: "Placements",
    singular: "placement",
    labelField: "name",
    detailFields: ["company", "batch"],
    auditLabel: true,
    fields: [
      { name: "name", label: "Student name", kind: "text", required: true, max: 120 },
      { name: "company", label: "Company", kind: "text", required: true, max: 120 },
      { name: "role", label: "Role", kind: "text", max: 120 },
      { name: "batch", label: "Batch", kind: "text", max: 20, placeholder: "e.g. 2025" },
      { name: "photo", label: "Photo", kind: "photo" },
      { name: "linkedin", label: "LinkedIn", kind: "url" },
    ],
  },
  alumni: {
    name: "alumni",
    photoField: "photo",
    title: "Alumni",
    singular: "alumnus",
    labelField: "name",
    detailFields: ["batch", "company"],
    auditLabel: false,
    fields: [
      { name: "name", label: "Name", kind: "text", required: true, max: 120 },
      { name: "batch", label: "Batch", kind: "text", max: 20, placeholder: "e.g. 2018" },
      { name: "department", label: "Department", kind: "text", max: 120 },
      { name: "currentRole", label: "Current role", kind: "text", max: 120 },
      { name: "company", label: "Company", kind: "text", max: 120 },
      { name: "location", label: "Location", kind: "text", max: 120 },
      { name: "photo", label: "Photo", kind: "photo" },
      {
        name: "linkedin",
        label: "LinkedIn",
        kind: "linkedin",
        help: "https://www.linkedin.com/in/... only.",
      },
      { name: "email", label: "Public email", kind: "email" },
      {
        name: "phone",
        label: "Public phone",
        kind: "phone",
        help: "Only with clear consent to show the number. 10-digit numbers become +91...",
      },
      {
        name: "helpWith",
        label: "Can help with",
        kind: "list",
        max: 300,
        placeholder: "Career advice; Referrals; Higher studies",
        help: "Separate topics with semicolons.",
      },
    ],
  },
  activities: {
    name: "activities",
    title: "About page: activity cards",
    singular: "activity card",
    labelField: "title",
    detailFields: ["icon"],
    photoField: "image",
    auditLabel: true,
    fields: [
      { name: "title", label: "Title", kind: "text", required: true, max: 120 },
      { name: "description", label: "Description", kind: "longtext", max: 600 },
      {
        name: "icon",
        label: "Icon",
        kind: "choice",
        options: ACTIVITY_ICONS,
        help: "Shown when there is no image.",
      },
      { name: "image", label: "Image", kind: "photo", help: "Optional. Replaces the icon." },
    ],
  },
  programs: {
    name: "programs",
    title: "Department page: programs",
    singular: "program",
    labelField: "name",
    detailFields: ["degree", "duration"],
    auditLabel: true,
    fields: [
      { name: "name", label: "Program name", kind: "text", required: true, max: 160 },
      { name: "degree", label: "Degree", kind: "text", max: 40, placeholder: "e.g. B.Tech" },
      {
        name: "duration",
        label: "Duration",
        kind: "text",
        max: 80,
        placeholder: "e.g. 4 Years (8 Semesters)",
      },
      { name: "intake", label: "Intake", kind: "text", max: 80, placeholder: "e.g. 90 Seats" },
      { name: "description", label: "Description", kind: "longtext", max: 1000 },
    ],
  },
  labs: {
    name: "labs",
    title: "Department page: laboratories",
    singular: "laboratory",
    labelField: "name",
    detailFields: [],
    photoField: "image",
    auditLabel: true,
    fields: [
      { name: "name", label: "Laboratory name", kind: "text", required: true, max: 160 },
      { name: "description", label: "Description", kind: "longtext", max: 1000 },
      { name: "image", label: "Image", kind: "photo", help: "Optional." },
    ],
  },
};

export const ENTITY_NAMES = Object.keys(ENTITIES) as EntityName[];

export function isEntityName(v: unknown): v is EntityName {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(ENTITIES, v);
}

/**
 * Where each setting is edited in the dashboard. "general" is the Settings section; the others are the
 * page sections (Home page, About page, Department page, Contact & privacy).
 */
export type SettingGroup = "home" | "about" | "department" | "contact" | "general";

export interface SettingLabel {
  label: string;
  group: SettingGroup;
  /** What the box does, including what happens when it is empty. */
  help?: string;
  long?: boolean;
}

const BUILT_IN = "Empty: the built-in text is shown.";
const PARAS = "A blank line starts a new paragraph. Plain text only: no HTML, formatting or links.";

/** Labels for the settings keys (the keys themselves come from scripts/lib/validate.mjs SETTING_KEYS). */
export const SETTING_LABELS: Record<string, SettingLabel> = {
  hero_title: { label: "Headline", group: "home", help: BUILT_IN },
  hero_subtitle: {
    label: "Sentence under the headline",
    group: "home",
    long: true,
    help: BUILT_IN,
  },
  hero_badge: {
    label: "Small badge above the headline",
    group: "home",
    help: `${BUILT_IN} (School of Engineering · CUSAT)`,
  },
  hero_image: {
    label: "Committee group photo",
    group: "home",
    help: "Shown behind the home page headline and at the top of the About page. Wide photo, resized in your browser to at most 1600 px WebP (400 KB). Removed: the built-in group photo is shown.",
  },
  hero_image_alt: {
    label: "Group photo description (alt text)",
    group: "home",
    help: "Who is in the photo, for screen readers (plain text). Empty: the photo is treated as decoration.",
  },
  hero_cta1_label: {
    label: "Button 1 text",
    group: "home",
    help: "Empty: this button is hidden.",
  },
  hero_cta1_link: {
    label: "Button 1 link",
    group: "home",
    help: "https://... or a page like /archive. Empty: /archive.",
  },
  hero_cta2_label: {
    label: "Button 2 text",
    group: "home",
    help: "Empty: this button is hidden.",
  },
  hero_cta2_link: {
    label: "Button 2 link",
    group: "home",
    help: "https://... or a page like /team. Empty: /team.",
  },
  stat_members: { label: "Number 1 (members)", group: "home", help: "Empty: hidden." },
  stat_members_label: { label: "Number 1 label", group: "home", help: "Empty: Members" },
  stat_papers: { label: "Number 2 (papers)", group: "home", help: "Empty: hidden." },
  stat_papers_label: { label: "Number 2 label", group: "home", help: "Empty: Question papers" },
  stat_placements: { label: "Number 3 (placements)", group: "home", help: "Empty: hidden." },
  stat_placements_label: { label: "Number 3 label", group: "home", help: "Empty: Placements" },
  announcement_text: {
    label: "Announcement banner text",
    group: "home",
    long: true,
    help: "Empty: no banner.",
  },
  announcement_link: {
    label: "Announcement link",
    group: "home",
    help: "https://... or a page like /archive. Empty: no link.",
  },
  about_intro: {
    label: "History & establishment",
    group: "about",
    long: true,
    help: `${PARAS} ${BUILT_IN}`,
  },
  about_objectives: {
    label: "Objectives (one per paragraph)",
    group: "about",
    long: true,
    help: `Each paragraph is one bullet point. ${PARAS} ${BUILT_IN}`,
  },
  patron_name: { label: "Patron name", group: "about", help: BUILT_IN },
  patron_title: { label: "Patron position", group: "about", help: BUILT_IN },
  patron_photo: {
    label: "Patron photo",
    group: "about",
    help: "Empty: an icon is shown instead.",
  },
  patron_photo_alt: {
    label: "Patron photo description (alt text)",
    group: "about",
    help: "Empty: the patron's name is used.",
  },
  patron_message: {
    label: "Patron message",
    group: "about",
    long: true,
    help: `${PARAS} Empty: no message.`,
  },
  dept_name: { label: "Division name", group: "department", help: BUILT_IN },
  dept_established: { label: "Year established", group: "department", help: BUILT_IN },
  dept_summary: {
    label: "About the division",
    group: "department",
    long: true,
    help: `${PARAS} ${BUILT_IN}`,
  },
  dept_vision: {
    label: "Vision",
    group: "department",
    long: true,
    help: `${PARAS} ${BUILT_IN}`,
  },
  dept_mission: {
    label: "Mission (one point per paragraph)",
    group: "department",
    long: true,
    help: `Each paragraph is one bullet point. ${PARAS} ${BUILT_IN}`,
  },
  contact_email: {
    label: "Contact email",
    group: "contact",
    help: "Contact page, report-a-problem and removal links. Empty: the built-in address.",
  },
  contact_phone: {
    label: "Contact phone",
    group: "contact",
    help: "Shown on the Contact page. Empty: hidden.",
  },
  contact_address: {
    label: "Postal address",
    group: "contact",
    long: true,
    help: `Each line is kept as typed. Plain text only. ${BUILT_IN}`,
  },
  contact_map_url: {
    label: "Google Maps embed link",
    group: "contact",
    help: "In Google Maps: Share → Embed a map → copy only the https://www.google.com/maps/embed?... address from the code. Empty: the built-in map.",
  },
  privacy_body: {
    label: "Privacy page: extra notes",
    group: "contact",
    long: true,
    help: `Shown after the fixed privacy sections, which stay in the code because they must match what the site really does. Only admins can change this. ${PARAS} Empty: no extra notes.`,
  },
  instagram_url: { label: "Instagram link", group: "general", help: "Empty: hidden." },
  linkedin_url: { label: "LinkedIn page link", group: "general", help: "Empty: hidden." },
  report_form_url: {
    label: "Report-a-problem Google Form link",
    group: "general",
    help: "Empty: the report button opens an email instead.",
  },
  report_form_file_entry: {
    label: "Form field for the file name",
    group: "general",
    help: "Looks like entry.123456789",
  },
  placement_brochure_url: {
    label: "Placement brochure link",
    group: "general",
    help: "Empty: hidden.",
  },
  footer_text: { label: "Extra footer line", group: "general", help: "Empty: hidden." },
};
