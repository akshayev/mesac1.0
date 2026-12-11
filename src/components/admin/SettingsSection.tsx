/**
 * The site settings (the same keys as the Sheet's settings tab), split by where they appear:
 *  - SettingsSection: the general ones (social links, forms, footer) plus the maintenance cards;
 *  - PageSection: one page's texts (Home, About, Department, Contact & privacy) and its content lists.
 * Each box's help text says what happens when it is left empty (src/shared/entities.ts SETTING_LABELS).
 */
import { useEffect, useId, useState, type FormEvent } from "react";
import {
  ADMIN_ONLY_SETTINGS,
  KEEP_EMPTY_SETTINGS,
  SETTING_KEYS,
  settingMax,
  type SettingKind,
} from "../../../scripts/lib/validate.mjs";
import { ENTITIES, SETTING_LABELS, type SettingGroup } from "@/shared/entities";
import pageDefaults from "@/data/page-defaults.json";
import { ApiError, api, errorText, type Me } from "./api";
import { ContentSection } from "./ContentSection";
import { PAGE_SECTIONS, type PageSectionId } from "./context";
import { CleanupCard, RefreshCard } from "./MaintenanceCards";
import { PhotoField } from "./PhotoField";
import { BUILT_IN_GROUP_PHOTO } from "@/lib/group-photo";
import { BTN_PRIMARY, CARD, Field, INPUT, Notice } from "./ui";

const HINT: Record<SettingKind, string | undefined> = {
  text: undefined,
  longtext: undefined,
  email: "email",
  url: "url",
  link: "text",
  photo: "text",
  embed: "url",
};

const BUILT_IN = pageDefaults.settings as Record<string, string>;

const TITLES: Record<SettingGroup, string> = {
  general: "Site settings",
  home: "Home page texts",
  about: "About page texts",
  department: "Department page texts",
  contact: "Contact & privacy texts",
};

export function SettingsSection({ me }: { me: Me }) {
  return (
    <div className="space-y-4">
      <RefreshCard me={me} />
      {me.role === "admin" && <CleanupCard me={me} />}
      <SettingsForm me={me} group="general" />
    </div>
  );
}

export function PageSection({ me, page }: { me: Me; page: PageSectionId }) {
  return (
    <div className="space-y-8">
      <SettingsForm me={me} group={page} />
      {PAGE_SECTIONS[page].lists.map((name) => (
        <section key={name} aria-labelledby={`list-${name}`} className="space-y-3">
          <h2 id={`list-${name}`} className="font-display text-lg font-bold text-foreground">
            {ENTITIES[name].title}
          </h2>
          <ContentSection def={ENTITIES[name]} me={me} />
        </section>
      ))}
    </div>
  );
}

function SettingsForm({ me, group }: { me: Me; group: SettingGroup }) {
  const uid = useId();
  const keys = Object.keys(SETTING_KEYS).filter(
    (k) => (SETTING_LABELS[k]?.group ?? "general") === group,
  );
  const [saved, setSaved] = useState<Record<string, string> | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ values: Record<string, string> }>("GET", "/settings")
      .then((r) => {
        setSaved(r.values);
        setValues(r.values);
      })
      .catch((err) => setMessage({ tone: "error", text: errorText(err) }));
  }, []);

  const readOnly = (key: string) => ADMIN_ONLY_SETTINGS.has(key) && me.role !== "admin";

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!saved) return;
    const changed = Object.fromEntries(
      keys
        .filter((k) => !readOnly(k) && (values[k] ?? "") !== (saved[k] ?? ""))
        .map((k) => [k, values[k] ?? ""]),
    );
    setBusy(true);
    setErrors({});
    setMessage(null);
    try {
      const r = await api<{ values: Record<string, string>; changed: string[] }>(
        "PUT",
        "/settings",
        changed,
      );
      setSaved(r.values);
      setValues(r.values);
      setMessage({
        tone: "ok",
        text: r.changed.length
          ? "Saved. The public pages update within a minute."
          : "Nothing changed.",
      });
    } catch (err) {
      setMessage({ tone: "error", text: errorText(err) });
      if (err instanceof ApiError) setErrors(err.errors);
    } finally {
      setBusy(false);
    }
  }

  function input(key: string, kind: SettingKind, id: string, describedBy?: string) {
    const set = (v: string) => setValues((cur) => ({ ...cur, [key]: v }));
    if (kind === "photo")
      return (
        <PhotoField
          id={id}
          name={SETTING_LABELS[key]?.label ?? key}
          value={values[key] ?? ""}
          onChange={set}
          uploads={me.uploads}
          describedBy={describedBy}
          profile={key === "hero_image" ? "hero" : "photo"}
          builtIn={key === "hero_image" ? BUILT_IN_GROUP_PHOTO : undefined}
        />
      );
    const common = {
      id,
      className: INPUT,
      value: values[key] ?? "",
      maxLength: settingMax(key),
      readOnly: readOnly(key),
      // An empty button label hides the button, so it gets no grey "built-in" text.
      placeholder: KEEP_EMPTY_SETTINGS.has(key) ? "(hidden)" : BUILT_IN[key],
      "aria-invalid": Boolean(errors[key]) || undefined,
      "aria-describedby": describedBy,
    };
    return kind === "longtext" ? (
      <textarea
        {...common}
        rows={key === "privacy_body" ? 10 : 5}
        onChange={(e) => set(e.target.value)}
      />
    ) : (
      <input {...common} type={HINT[kind] ?? "text"} onChange={(e) => set(e.target.value)} />
    );
  }

  return (
    <form onSubmit={submit} className={`${CARD} space-y-4`} noValidate>
      <h2 className="font-display text-base font-bold text-foreground">{TITLES[group]}</h2>
      <p className="text-sm text-muted-foreground">
        Under each box it says what happens when the box is empty. Grey text in an empty box is the
        built-in text the page shows.
      </p>
      {saved === null && !message && <p className="text-sm text-muted-foreground">Loading…</p>}
      {saved && (
        <div className="grid gap-4 sm:grid-cols-2">
          {keys.map((key) => {
            const kind = SETTING_KEYS[key];
            const meta = SETTING_LABELS[key] ?? { label: key, group: "general" };
            const id = `${uid}-${key}`;
            const describedBy = errors[key] ? `${id}-error` : meta.help ? `${id}-help` : undefined;
            const wide = meta.long || kind === "longtext" || kind === "photo" || kind === "embed";
            return (
              <div key={key} className={wide ? "sm:col-span-2" : ""}>
                <Field id={id} label={meta.label} help={meta.help} error={errors[key]}>
                  {input(key, kind, id, describedBy)}
                </Field>
                {readOnly(key) && (
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Read-only: only an admin can change this.
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      <button type="submit" className={BTN_PRIMARY} disabled={busy || !saved}>
        {busy ? "Saving…" : group === "general" ? "Save settings" : "Save texts"}
      </button>
    </form>
  );
}
