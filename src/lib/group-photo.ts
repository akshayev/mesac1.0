/**
 * The committee group photo. It is the home page background and the About page header, and is edited as the
 * `hero_image` setting (dashboard: Home → "Committee group photo"; Sheet: settings tab). Empty, or a value
 * that is not a usable image link: the built-in photo bundled with the site.
 *
 * Plain functions with relative imports, so scripts/tests/group-photo.test.mjs can import this file.
 */
import { photoUrl } from "../../scripts/lib/validate.mjs";

export const BUILT_IN_GROUP_PHOTO = "/images/home/hero.webp";

export interface GroupPhoto {
  src: string;
  /** Plain text for the alt attribute; empty means the photo is treated as decoration. */
  alt: string;
  builtIn: boolean;
}

export function groupPhoto(settings: {
  hero_image?: string | null;
  hero_image_alt?: string | null;
}): GroupPhoto {
  const src = photoUrl(settings.hero_image ?? "");
  const alt = String(settings.hero_image_alt ?? "").trim();
  return src ? { src, alt, builtIn: false } : { src: BUILT_IN_GROUP_PHOTO, alt, builtIn: true };
}
