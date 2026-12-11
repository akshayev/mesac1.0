import { useState } from "react";
import type { ArchiveDocument } from "@/types";
import { FileText, Maximize2, Eye } from "lucide-react";
import { documentActions, getReportUrl } from "@/lib/archive";
import { useSettings } from "@/data/site";
import {
  DownloadButton,
  DownloadNote,
  InAppBrowserTip,
  OpenInDriveLink,
  ReportLink,
  UnavailableNotice,
} from "./ArchiveActions";
import { PreviewDialog, PreviewSurface } from "./PreviewSurface";
import { usePreviewMode } from "./usePreviewMode";

export interface DocumentPreviewViewerProps {
  document: ArchiveDocument;
  className?: string;
}

/**
 * The preview box on a document page. Nothing loads until the visitor taps "Load preview" (saves data).
 * Then: the site's own viewer when the build copied the PDF, otherwise Google Drive's viewer, and a plain
 * link if both fail (see PreviewSurface). "Expand" opens a full-screen overlay; Esc closes it.
 * The row under the preview (Open in Drive · Download · Report) is always visible.
 */
export function DocumentPreviewViewer({ document, className = "" }: DocumentPreviewViewerProps) {
  const actions = documentActions(document);
  const preview = usePreviewMode(document);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const settings = useSettings();
  const reportUrl = getReportUrl(document, settings);
  const ownCopy = Boolean(document.localUrl) && actions.state === "ok";

  return (
    <div
      className={`rounded-2xl border border-border/80 bg-card overflow-hidden shadow-sm flex flex-col ${className}`}
    >
      {/* TOOLBAR */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/80 bg-card/80 px-4 py-3 backdrop-blur-sm">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gold/15 text-gold shrink-0">
            <FileText className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <span className="text-xs font-semibold text-foreground line-clamp-1">
              Document Preview
            </span>
            <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
              {document.preview?.fileSize && <span>{document.preview.fileSize}</span>}
              {document.scheme && (
                <>
                  {document.preview?.fileSize && <span>•</span>}
                  <span>{document.scheme}</span>
                </>
              )}
            </div>
          </div>
        </div>

        {preview.mode && preview.mode !== "link" && (
          <button
            type="button"
            onClick={() => setIsFullscreen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-secondary/80 px-3 py-1.5 text-xs font-medium text-foreground hover:bg-secondary transition-colors cursor-pointer min-h-[36px]"
            title="Expand preview (Esc to close)"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            <span>Expand</span>
          </button>
        )}
      </div>

      <div className="px-4 pt-3 empty:hidden">
        <InAppBrowserTip />
      </div>

      {/* VIEWER */}
      <div className="relative mt-3 w-full bg-neutral-950/90 h-[460px] sm:h-[560px]">
        {actions.state === "unavailable" ? (
          <div className="flex h-full items-center justify-center p-6">
            <div className="max-w-sm">
              <UnavailableNotice document={document} reportUrl={reportUrl} />
            </div>
          </div>
        ) : preview.mode ? (
          // Only one viewer at a time, so expanding doesn't load the file twice.
          !isFullscreen && (
            <PreviewSurface
              document={document}
              mode={preview.mode}
              fellBack={preview.fellBack}
              onFail={preview.fail}
            />
          )
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center p-6 text-center text-white/80">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white/10 text-gold mb-4 border border-white/10">
              <FileText className="h-7 w-7" aria-hidden="true" />
            </div>
            <h2 className="font-display text-lg sm:text-xl font-bold text-white">
              Preview this paper
            </h2>
            <p className="mt-2 max-w-sm text-xs sm:text-sm text-white/70 leading-relaxed">
              {ownCopy
                ? "Opens right here. No Google sign-in needed."
                : "Opens Google Drive's viewer here. If it stays blank, open the file in Drive or download it."}
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={preview.start}
                className="inline-flex items-center gap-2 rounded-xl gradient-gold text-primary font-bold px-4 py-2 text-xs shadow-sm hover:brightness-105 active:scale-95 transition-all min-h-[44px] cursor-pointer"
              >
                <Eye className="h-4 w-4" />
                <span>Load preview</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ALWAYS-VISIBLE ROW */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border/80 bg-card px-4 py-3 text-xs">
        <OpenInDriveLink
          document={document}
          className="min-h-[36px] font-semibold text-foreground hover:text-gold"
        />
        <DownloadButton document={document} size="md" />
        <ReportLink
          document={document}
          reportUrl={reportUrl}
          className="min-h-[36px] font-medium text-muted-foreground hover:text-foreground"
        />
        <div className="basis-full text-[11px] text-muted-foreground empty:hidden">
          <DownloadNote document={document} />
        </div>
      </div>

      {isFullscreen && preview.mode && (
        <PreviewDialog
          document={document}
          mode={preview.mode}
          fellBack={preview.fellBack}
          onFail={preview.fail}
          onClose={() => setIsFullscreen(false)}
        />
      )}
    </div>
  );
}
