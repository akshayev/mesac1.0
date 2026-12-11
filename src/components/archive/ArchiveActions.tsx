/**
 * Small pieces shared by the archive card, the document page and the preview: the Download button (own copy,
 * Drive, or turned off by the owner), the "isn't shared properly" notice, the in-app browser tip and the
 * "Preview not loading?" helper. Every state shows one sentence and one working next step.
 */
import { useEffect, useState } from "react";
import { AlertTriangle, Download, ExternalLink, Flag, Info, Lock, Smartphone } from "lucide-react";
import type { ArchiveDocument } from "@/types";
import { useSettings } from "@/data/site";
import {
  documentActions,
  DRIVE_QUOTA_NOTE,
  getReportUrl,
  isInAppBrowser,
  UNAVAILABLE_NOTE,
} from "@/lib/archive";

type Size = "sm" | "md" | "lg";
const SIZES: Record<Size, string> = {
  sm: "px-3.5 py-2 text-xs min-h-[40px]",
  md: "px-3.5 py-1.5 text-xs min-h-[36px]",
  lg: "w-full justify-center px-5 py-3 text-sm min-h-[44px]",
};

/** Download: same-origin file with a readable name, Drive's download, or a disabled button with the reason. */
export function DownloadButton({
  document: doc,
  size = "sm",
  label = "Download",
}: {
  document: ArchiveDocument;
  size?: Size;
  label?: string;
}) {
  const { download } = documentActions(doc);
  const cls = `inline-flex items-center gap-1.5 rounded-xl font-bold shadow-sm transition-all ${SIZES[size]}`;
  if (download.kind === "none") return null;
  if (download.kind === "restricted") {
    const id = `dl-off-${doc.id}`;
    return (
      <span className="inline-flex flex-col items-start gap-1">
        <button
          type="button"
          disabled
          aria-describedby={id}
          className={`${cls} cursor-not-allowed border border-border bg-secondary/60 text-muted-foreground`}
        >
          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{label}</span>
        </button>
        <span id={id} className="text-[11px] leading-snug text-muted-foreground">
          Downloads turned off by the owner. Read it in Drive.
        </span>
      </span>
    );
  }
  const common = {
    className: `${cls} gradient-gold text-primary hover:brightness-105 active:scale-95`,
    "aria-label": `${label}: ${doc.title}`,
  };
  if (download.kind === "local") {
    return (
      <a href={download.href} download={download.fileName} {...common}>
        <Download className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{label}</span>
      </a>
    );
  }
  return (
    <a href={download.href} target="_blank" rel="noreferrer" {...common}>
      <Download className="h-3.5 w-3.5" aria-hidden="true" />
      <span>{label}</span>
    </a>
  );
}

export function OpenInDriveLink({
  document: doc,
  className = "",
  label = "Open in Drive",
}: {
  document: ArchiveDocument;
  className?: string;
  label?: string;
}) {
  return (
    <a
      href={documentActions(doc).driveUrl}
      target="_blank"
      rel="noreferrer"
      className={`inline-flex items-center gap-1.5 ${className}`}
    >
      <ExternalLink className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
      <span>{label}</span>
    </a>
  );
}

/** Shown instead of Preview/Download when Drive refuses the file (404 / no permission at the last crawl). */
export function UnavailableNotice({
  document: doc,
  reportUrl,
  compact = false,
}: {
  document: ArchiveDocument;
  reportUrl?: string;
  compact?: boolean;
}) {
  const settings = useSettings();
  const report = reportUrl ?? getReportUrl(doc, settings);
  return (
    <div
      role="status"
      className={`rounded-xl border border-amber-500/40 bg-amber-500/10 text-foreground ${compact ? "p-3 text-xs" : "p-4 text-sm"}`}
      data-testid="unavailable-notice"
    >
      <p className="flex items-start gap-2">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500 mt-px" aria-hidden="true" />
        <span>
          {UNAVAILABLE_NOTE}{" "}
          <a
            href={report}
            target="_blank"
            rel="noreferrer"
            className="font-semibold text-gold underline"
          >
            Report it
          </a>{" "}
          so the team can fix the sharing.
        </span>
      </p>
      <OpenInDriveLink
        document={doc}
        label="Try Open in Drive"
        className="mt-2 font-semibold text-gold hover:underline min-h-[32px]"
      />
    </div>
  );
}

/** One line for visitors inside Instagram, Facebook, WhatsApp, LINE or Snapchat's own browser. */
export function InAppBrowserTip() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    // After hydration only: the server cannot know the browser.
    setShow(isInAppBrowser(navigator.userAgent));
  }, []);
  if (!show) return null;
  return (
    <p
      className="flex items-start gap-2 rounded-xl border border-gold/40 bg-gold/10 px-3 py-2 text-xs text-foreground"
      data-testid="in-app-tip"
    >
      <Smartphone className="h-3.5 w-3.5 shrink-0 text-gold mt-px" aria-hidden="true" />
      <span>
        Papers open best in Chrome or Safari: use your app&apos;s menu (⋯) and choose{" "}
        <strong>Open in browser</strong>.
      </span>
    </p>
  );
}

/** "Preview not loading?" with three short steps; appears a few seconds after Drive's viewer starts. */
export function DrivePreviewHelp({ document: doc }: { document: ArchiveDocument }) {
  const actions = documentActions(doc);
  return (
    <div
      className="rounded-xl border border-white/15 bg-neutral-900/95 p-3 text-xs text-white/90 shadow-lg"
      role="note"
      data-testid="drive-help"
    >
      <p className="mb-1.5 flex items-center gap-1.5 font-semibold text-white">
        <Info className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
        Preview not loading?
      </p>
      <ol className="list-decimal space-y-1 pl-5">
        <li>
          <a
            href={actions.driveUrl}
            target="_blank"
            rel="noreferrer"
            className="text-gold underline"
          >
            Open it in a new tab
          </a>
          .
        </li>
        <li>
          Sign in with the Google account you use for CUSAT mail, or use Chrome or Safari instead of
          an app&apos;s built-in browser.
        </li>
        <li>
          {actions.download.kind === "drive" || actions.download.kind === "local" ? (
            <>
              <a
                href={actions.download.href}
                {...(actions.download.kind === "local"
                  ? { download: actions.download.fileName }
                  : { target: "_blank", rel: "noreferrer" })}
                className="text-gold underline"
              >
                Download it
              </a>{" "}
              instead.
            </>
          ) : (
            <>Read it in Drive instead (the owner turned off downloads).</>
          )}
        </li>
      </ol>
    </div>
  );
}

/** The quota note under a Drive download (own copies have no quota; restricted files explain themselves). */
export function DownloadNote({ document: doc }: { document: ArchiveDocument }) {
  const { download } = documentActions(doc);
  if (download.kind !== "drive") return null;
  return (
    <span className="flex items-start gap-2">
      <Info className="h-3.5 w-3.5 text-gold shrink-0 mt-px" aria-hidden="true" />
      <span>{DRIVE_QUOTA_NOTE}</span>
    </span>
  );
}

export function ReportLink({
  document: doc,
  reportUrl,
  className = "",
  label = "Report",
}: {
  document: ArchiveDocument;
  reportUrl?: string;
  className?: string;
  label?: string;
}) {
  const settings = useSettings();
  return (
    <a
      href={reportUrl ?? getReportUrl(doc, settings)}
      target="_blank"
      rel="noreferrer"
      className={`inline-flex items-center gap-1 ${className}`}
      title="Report a problem with this file"
    >
      <Flag className="h-3 w-3" aria-hidden="true" />
      <span>{label}</span>
    </a>
  );
}
