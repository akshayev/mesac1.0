/**
 * Photo picker: shrinks the chosen image in the browser and uploads it. Normal photos: max 600 px, at most
 * 300 KB. The home page background (profile "hero"): max 1600 px, at most 400 KB; the server accepts the
 * larger size only for that setting. A link (https, Google Drive, people/name.webp) can also be typed.
 * With `builtIn` (the committee group photo), the field shows a wide preview of what the pages show (the
 * chosen photo, or the built-in one) and says "Replace photo" / "Remove photo (use the built-in one)".
 */
import { useRef, useState } from "react";
import { PersonAvatar } from "@/components/PersonAvatar";
import { photoUrl } from "../../../scripts/lib/validate.mjs";
import { api, errorText } from "./api";
import { BTN, INPUT } from "./ui";

export type PhotoProfile = "photo" | "hero";
const PROFILES: Record<PhotoProfile, { side: number; bytes: number }> = {
  photo: { side: 600, bytes: 300 * 1024 },
  hero: { side: 1600, bytes: 400 * 1024 },
};

async function shrink(file: File, profile: PhotoProfile): Promise<Blob> {
  const { side, bytes } = PROFILES[profile];
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot resize images.");
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const toBlob = (type: string, quality: number) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  for (const quality of [0.85, 0.75, 0.65, 0.5, 0.4]) {
    let blob = await toBlob("image/webp", quality);
    // Older browsers ignore WebP and return PNG: use JPEG there.
    if (blob && blob.type !== "image/webp") blob = await toBlob("image/jpeg", quality);
    if (blob && blob.size <= bytes) return blob;
  }
  throw new Error(
    `This photo is still larger than ${bytes / 1024} KB after shrinking. Try another one.`,
  );
}

export function PhotoField({
  id,
  name,
  value,
  onChange,
  uploads,
  describedBy,
  profile = "photo",
  builtIn,
}: {
  id: string;
  name: string;
  value: string;
  onChange: (v: string) => void;
  uploads: boolean;
  describedBy?: string;
  profile?: PhotoProfile;
  /** The image the site shows when this field is empty (enables the wide preview). */
  builtIn?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  async function pick(file: File | undefined) {
    if (!file) return;
    setError("");
    setBusy(true);
    try {
      const blob = await shrink(file, profile);
      const query = profile === "hero" ? "?profile=hero" : "";
      const { path } = await api<{ path: string }>("POST", `/upload${query}`, blob);
      onChange(path);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  const shown = builtIn ? photoUrl(value) || builtIn : "";
  return (
    <div className="space-y-2">
      {builtIn && (
        <figure className="space-y-1">
          <img
            src={shown}
            alt=""
            className="aspect-[5/2] w-full rounded-2xl border border-border/80 object-cover"
            data-testid={`${id}-preview`}
          />
          <figcaption className="text-[11px] text-muted-foreground">
            {value && photoUrl(value) === ""
              ? "This link is not a usable image; the built-in photo is shown until it is fixed."
              : value
                ? "Preview of your photo (save to publish it)."
                : "The built-in group photo is shown."}
          </figcaption>
        </figure>
      )}
      <div className="flex items-center gap-3">
        {!builtIn && (
          <PersonAvatar
            name={name || "?"}
            photo={value}
            className="h-16 w-16 shrink-0 rounded-2xl border border-border/80"
          />
        )}
        <div className="flex flex-wrap gap-2">
          {uploads ? (
            <>
              <input
                ref={fileRef}
                id={`${id}-file`}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="peer sr-only"
                onChange={(e) => pick(e.target.files?.[0])}
              />
              <label
                htmlFor={`${id}-file`}
                className={`${BTN} cursor-pointer peer-focus-visible:ring-2 peer-focus-visible:ring-gold`}
              >
                {busy ? "Uploading…" : builtIn ? "Replace photo" : "Choose photo"}
              </label>
            </>
          ) : (
            <p id={`${id}-no-upload`} role="note" className="text-[11px] text-muted-foreground">
              Photo upload needs R2 photo storage, which is not set up on this site. Paste an
              https:// image link or a Google Drive share link below instead.
            </p>
          )}
          {value && (
            <button type="button" className={BTN} onClick={() => onChange("")}>
              {builtIn ? "Remove photo (use the built-in one)" : "Remove"}
            </button>
          )}
        </div>
      </div>
      <input
        id={id}
        className={INPUT}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="or paste a link: https://…, a Google Drive link, people/name.webp"
        aria-describedby={
          [describedBy, uploads ? "" : `${id}-no-upload`].filter(Boolean).join(" ") || undefined
        }
      />
      {error && <p className="text-[11px] font-semibold text-red-300">{error}</p>}
    </div>
  );
}
