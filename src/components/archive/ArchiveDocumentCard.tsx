import { Link } from "@tanstack/react-router";
import type { ArchiveDocument } from "@/types";
import { FileText, Eye, Calendar, BookOpen, Layers, Users } from "lucide-react";
import {
  DOCUMENT_TYPE_LABELS,
  DOCUMENT_TYPE_STYLES,
  documentActions,
  formatExamSession,
  formatSemester,
} from "@/lib/archive";
import { DownloadButton, UnavailableNotice } from "./ArchiveActions";
import { PreviewDialog } from "./PreviewSurface";
import { usePreviewMode } from "./usePreviewMode";

export interface ArchiveDocumentCardProps {
  document: ArchiveDocument;
  className?: string;
}

/**
 * One paper in the archive list. Files the site has its own copy of get "Preview" (opens the built-in
 * viewer full-screen); others link to their page, which has Drive's viewer and help. Files Drive refuses
 * show a notice with Report and Open in Drive instead of buttons that would not work.
 */
export function ArchiveDocumentCard({ document, className = "" }: ArchiveDocumentCardProps) {
  const actions = documentActions(document);
  const preview = usePreviewMode(document);
  const canPreviewHere = actions.state === "ok" && Boolean(document.localUrl);
  const typeStyle = DOCUMENT_TYPE_STYLES[document.type] || DOCUMENT_TYPE_STYLES.question_paper;
  const typeLabel = DOCUMENT_TYPE_LABELS[document.type] || document.type.replace("_", " ");

  return (
    <article
      className={`group relative flex flex-col justify-between rounded-2xl border border-border/80 bg-card p-5 sm:p-6 shadow-sm card-lift transition-all hover:border-gold/50 ${className}`}
    >
      <div>
        {/* TOP ROW: TYPE BADGE & PROGRAM / SEMESTER */}
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider ${typeStyle.badge}`}
          >
            <FileText className="h-3 w-3" aria-hidden="true" />
            <span>{typeLabel}</span>
          </span>

          <div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
            <span className="rounded-md bg-secondary/80 px-2 py-0.5 text-foreground text-[11px]">
              {document.program}
            </span>
            {document.semester && (
              <span className="rounded-md bg-secondary/60 px-2 py-0.5 text-muted-foreground text-[11px]">
                {formatSemester(document.semester, true)}
              </span>
            )}
          </div>
        </div>

        {/* DOCUMENT TITLE */}
        <h3 className="font-display text-base sm:text-lg font-bold text-foreground leading-snug group-hover:text-gold transition-colors">
          <Link
            to="/archive/$documentId"
            params={{ documentId: document.id }}
            className="hover:underline focus:outline-none focus:ring-1 focus:ring-gold rounded"
          >
            {document.title}
          </Link>
        </h3>

        {/* SUBJECT & CODE */}
        <div className="mt-2.5 flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <BookOpen className="h-3.5 w-3.5 text-gold shrink-0" aria-hidden="true" />
          <span className="text-foreground font-semibold line-clamp-1">{document.subject}</span>
          {document.subjectCode && (
            <span className="font-mono text-[11px] text-muted-foreground shrink-0">
              ({document.subjectCode})
            </span>
          )}
        </div>

        {/* METADATA CHIPS (SCHEME & EXAM SESSION) */}
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
          {document.scheme && (
            <span className="inline-flex items-center gap-1 rounded-md bg-secondary/40 border border-border/60 px-2 py-0.5">
              <Layers className="h-3 w-3 text-gold/80" aria-hidden="true" />
              <span>{document.scheme}</span>
            </span>
          )}

          {(document.examYear || document.examMonth) && (
            <span className="inline-flex items-center gap-1 rounded-md bg-secondary/40 border border-border/60 px-2 py-0.5">
              <Calendar className="h-3 w-3 text-gold/80" aria-hidden="true" />
              <span>{formatExamSession(document)}</span>
            </span>
          )}

          {document.batch && (
            <span className="inline-flex items-center gap-1 rounded-md bg-secondary/40 border border-border/60 px-2 py-0.5">
              <Users className="h-3 w-3 text-gold/80" aria-hidden="true" />
              <span>{document.batch}</span>
            </span>
          )}

          {document.preview?.fileSize && (
            <span className="text-muted-foreground/80 px-1">{document.preview.fileSize}</span>
          )}
        </div>
      </div>

      {/* BOTTOM ACTIONS (only ones that work for this file) */}
      <div className="mt-5 pt-4 border-t border-border/80">
        {actions.state === "unavailable" ? (
          <UnavailableNotice document={document} compact />
        ) : (
          <div className="flex flex-wrap items-start justify-between gap-2">
            {canPreviewHere ? (
              <button
                type="button"
                onClick={preview.start}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-secondary/80 px-3.5 py-2 text-xs font-semibold text-foreground hover:bg-secondary transition-colors min-h-[40px] cursor-pointer"
                aria-label={`Preview ${document.title}`}
              >
                <Eye className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
                <span>Preview</span>
              </button>
            ) : (
              <Link
                to="/archive/$documentId"
                params={{ documentId: document.id }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-secondary/80 px-3.5 py-2 text-xs font-semibold text-foreground hover:bg-secondary transition-colors min-h-[40px] cursor-pointer"
              >
                <Eye className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
                <span>View Details</span>
              </Link>
            )}
            <DownloadButton document={document} size="sm" />
          </div>
        )}
      </div>

      {preview.mode && (
        <PreviewDialog
          document={document}
          mode={preview.mode}
          fellBack={preview.fellBack}
          onFail={preview.fail}
          onClose={preview.close}
        />
      )}
    </article>
  );
}
