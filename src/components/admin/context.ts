/** Dashboard sections and the signed-in user, shared by the shell and the section pages. */
import { createContext, useContext } from "react";
import type { EntityName } from "@/shared/entities";
import type { Me } from "./api";

export const SECTIONS = [
  { id: "team", label: "Team" },
  { id: "achievements", label: "Achievements" },
  { id: "placements", label: "Placements" },
  { id: "alumni", label: "Alumni" },
  { id: "home", label: "Home page" },
  { id: "about", label: "About page" },
  { id: "department", label: "Department page" },
  { id: "contact", label: "Contact & privacy" },
  { id: "submissions", label: "Submissions", needsSubmissions: true },
  { id: "settings", label: "Settings" },
  { id: "admins", label: "Admins", adminOnly: true },
  { id: "activity", label: "Activity" },
] as const;

/** The page sections: their settings group and the content lists shown under the texts. */
export const PAGE_SECTIONS = {
  home: { lists: [] },
  about: { lists: ["activities"] },
  department: { lists: ["programs", "labs"] },
  contact: { lists: [] },
} as const satisfies Record<string, { lists: readonly EntityName[] }>;
export type PageSectionId = keyof typeof PAGE_SECTIONS;
export const isPageSection = (v: string): v is PageSectionId =>
  Object.prototype.hasOwnProperty.call(PAGE_SECTIONS, v);

export const MeContext = createContext<Me | null>(null);
export const useMe = () => useContext(MeContext);
