/**
 * Shows one document with the preview method the parent picked (see viewerOrder in src/lib/archive-links.ts):
 *   "pdfjs"  the site's own viewer on the copy in /files (PdfViewer, loaded on demand)
 *   "drive"  Google Drive's viewer in an iframe, with "Preview not loading?" help after DRIVE_HELP_DELAY_MS
 *   "link"   no embedded preview: a plain "Open PDF" link and Download
 * When a method fails, `onFail` tells the parent, which moves to the next one.
 */
import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import type { PdfViewerProps } from "./PdfViewer";
import { createPortal } from "react-dom";
import { ExternalLink, FileText, Loader2, X } from "lucide-react";
import type { ArchiveDocument } from "@/types";
import { documentActions, getPreviewUrl, type ViewerKind } from "@/lib/archive";
import { DownloadButton, DrivePreviewHelp } from "./ArchiveActions";

export const DRIVE_HELP_DELAY_MS = 8000;

// Never part of the server bundle (import.meta.env.SSR is a build-time constant), and on the client a
// separate chunk fetched only when a preview is opened.
const NoViewer: ComponentType<PdfViewerProps> = () => null;
const PdfViewer = lazy<ComponentType<PdfViewerProps>>(() =>
  import.meta.env.SSR ? Promise.resolve({ default: NoViewer }) : import("./PdfViewer"),
);

/** Calls onError instead of breaking the page when the viewer chunk fails to load or throws. */
class ViewerBoundary extends Component<
  { onError: () => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

const FALLBACK_NOTE: Partial<Record<ViewerKind, string>> = {
  drive: "Our viewer couldn't open this file, so Google Drive's viewer is shown instead.",
  link: "The preview isn't working on this device. Open or download the PDF instead.",
};

export function PreviewSurface({
  document: doc,
  mode,
  fellBack,
  onFail,
}: {
  document: ArchiveDocument;
  mode: ViewerKind;
  /** True when an earlier method failed (shows a one-line note). */
  fellBack: boolean;
  onFail: (mode: ViewerKind) => void;
}) {
  const note = fellBack ? FALLBACK_NOTE[mode] : undefined;
  return (
    <div className="flex h-full w-full flex-col" data-testid={`preview-${mode}`}>
      {note && (
        <p className="bg-amber-500/15 px-3 py-1.5 text-[11px] text-amber-200" role="status">
          {note}
        </p>
      )}
      <div className="relative min-h-0 flex-1">
        {mode === "pdfjs" && doc.localUrl && (
          <ViewerBoundary onError={() => onFail("pdfjs")}>
            <Suspense
              fallback={
                <div className="flex h-full items-center justify-center gap-2 text-sm text-white/70">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Opening the paper…
                </div>
              }
            >
              <PdfViewer url={doc.localUrl} title={doc.title} onFail={() => onFail("pdfjs")} />
            </Suspense>
          </ViewerBoundary>
        )}
        {mode === "drive" && <DriveFrame document={doc} />}
        {mode === "link" && <LinkFallback document={doc} />}
      </div>
    </div>
  );
}

function DriveFrame({ document: doc }: { document: ArchiveDocument }) {
  const [showHelp, setShowHelp] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setShowHelp(true), DRIVE_HELP_DELAY_MS);
    return () => window.clearTimeout(t);
  }, []);
  return (
    <>
      <iframe
        src={getPreviewUrl(doc)}
        title={`Preview of ${doc.title}`}
        className="h-full w-full border-0 bg-white"
        allow="autoplay"
      />
      {showHelp && (
        <div className="absolute inset-x-2 bottom-2 sm:left-auto sm:max-w-sm">
          <DrivePreviewHelp document={doc} />
        </div>
      )}
    </>
  );
}

function LinkFallback({ document: doc }: { document: ArchiveDocument }) {
  const { openUrl } = documentActions(doc);
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center text-white/80">
      <FileText className="h-8 w-8 text-gold" aria-hidden="true" />
      <p className="max-w-xs text-sm">
        Open the PDF in your browser&apos;s own viewer, or download it.
      </p>
      <div className="flex flex-wrap items-center justify-center gap-3">
        <a
          href={openUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/20"
        >
          <ExternalLink className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
          Open PDF
        </a>
        <DownloadButton document={doc} size="sm" />
      </div>
    </div>
  );
}

/** Full-screen preview (portalled: <main> is its own stacking context below the navbar). Esc closes. */
export function PreviewDialog({
  document: doc,
  mode,
  fellBack,
  onFail,
  onClose,
}: {
  document: ArchiveDocument;
  mode: ViewerKind;
  fellBack: boolean;
  onFail: (mode: ViewerKind) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const prevOverflow = window.document.body.style.overflow;
    window.document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      window.document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Preview of ${doc.title}`}
      className="fixed inset-0 z-[200] flex flex-col bg-black"
      data-lenis-prevent=""
    >
      <div className="flex items-center justify-between gap-2 px-3 py-2 text-white">
        <span className="min-w-0 flex-1 text-xs sm:text-sm font-semibold line-clamp-1">
          {doc.title}
        </span>
        <DownloadButton document={doc} size="md" />
        <button
          type="button"
          onClick={onClose}
          aria-label="Close preview (Esc)"
          autoFocus
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-white/20 bg-white/10 hover:bg-white/20 cursor-pointer"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="min-h-0 flex-1">
        <PreviewSurface document={doc} mode={mode} fellBack={fellBack} onFail={onFail} />
      </div>
    </div>,
    window.document.body,
  );
}
