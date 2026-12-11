/**
 * The site's own PDF viewer, for papers the build copied to /files/<id>.pdf.
 *
 * Loaded only after the visitor taps Preview (React.lazy in PreviewSurface), so PDF.js is never part of the
 * main bundle. PDF.js and its worker are served from this site (the worker is a hashed file under /assets),
 * fonts and the non-WebAssembly image decoders from /pdfjs/ (copied by scripts/copy-pdfjs-assets.mjs).
 *
 * Only pages near the screen are drawn (to <canvas>); pages that scroll away are cleared to save memory on
 * phones. Controls: page n/N with previous/next, zoom out/in, fit width. Keys: ←/→ or PgUp/PgDn change page,
 * + and − zoom, 0 fits the width. Touch: the page area scrolls natively.
 *
 * If the file cannot be opened within LOAD_TIMEOUT_MS, or PDF.js fails, `onFail` is called and the parent
 * moves on to the next preview method (Drive's viewer, then a plain link).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Minus, Plus, MoveHorizontal, Loader2 } from "lucide-react";
import * as pdfjs from "pdfjs-dist";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

export const LOAD_TIMEOUT_MS = 15000;
const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3];
const MAX_PIXEL_RATIO = 2;
const PAGE_GAP = 12;

export interface PdfViewerProps {
  url: string;
  title: string;
  onFail: (reason: string) => void;
  className?: string;
}

interface PageSize {
  width: number;
  height: number;
}

export default function PdfViewer({ url, title, onFail, className = "" }: PdfViewerProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [sizes, setSizes] = useState<PageSize[]>([]);
  const [containerWidth, setContainerWidth] = useState(0);
  const [zoomIndex, setZoomIndex] = useState(ZOOM_STEPS.indexOf(1));
  const [current, setCurrent] = useState(1);
  const failRef = useRef(onFail);
  useEffect(() => {
    failRef.current = onFail;
  }, [onFail]);
  // Stable for the pages' effects, so a parent re-render never redraws them.
  const failOnce = useCallback((reason: string) => failRef.current(reason), []);

  // Load the document (and every page's size, so the scroll height is right before drawing).
  useEffect(() => {
    let cancelled = false;
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
    const origin = window.location.origin;
    const task = pdfjs.getDocument({
      url,
      useWasm: false,
      wasmUrl: `${origin}/pdfjs/wasm/`,
      standardFontDataUrl: `${origin}/pdfjs/standard_fonts/`,
      enableXfa: false,
    });
    const timer = window.setTimeout(() => {
      if (!cancelled) {
        cancelled = true;
        void task.destroy();
        failRef.current("timeout");
      }
    }, LOAD_TIMEOUT_MS);
    task.promise
      .then(async (pdf) => {
        const pages: PageSize[] = [];
        for (let i = 1; i <= pdf.numPages; i++) {
          const page = await pdf.getPage(i);
          const v = page.getViewport({ scale: 1 });
          pages.push({ width: v.width, height: v.height });
        }
        if (cancelled) return;
        window.clearTimeout(timer);
        setSizes(pages);
        setDoc(pdf);
      })
      .catch((err: unknown) => {
        window.clearTimeout(timer);
        if (cancelled) return;
        cancelled = true;
        failRef.current(err instanceof Error ? err.name : "error");
      });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      void task.destroy();
    };
  }, [url]);

  // Track the width available for "fit width".
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setContainerWidth(el.clientWidth));
    ro.observe(el);
    setContainerWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const fitScale = useMemo(() => {
    const widest = Math.max(1, ...sizes.map((s) => s.width));
    return containerWidth > 0 ? (containerWidth - 2 * PAGE_GAP) / widest : 1;
  }, [sizes, containerWidth]);
  const scale = fitScale * ZOOM_STEPS[zoomIndex];

  const pageTops = useMemo(() => {
    const tops: number[] = [];
    let y = PAGE_GAP;
    for (const s of sizes) {
      tops.push(y);
      y += Math.floor(s.height * scale) + PAGE_GAP;
    }
    return tops;
  }, [sizes, scale]);

  const goTo = useCallback(
    (n: number) => {
      const el = scrollRef.current;
      if (!el || !sizes.length) return;
      const page = Math.min(Math.max(1, n), sizes.length);
      el.scrollTo({ top: pageTops[page - 1] - PAGE_GAP, behavior: "auto" });
      setCurrent(page);
    },
    [pageTops, sizes.length],
  );

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const probe = el.scrollTop + el.clientHeight / 3;
    let n = 1;
    for (let i = 0; i < pageTops.length; i++) if (pageTops[i] <= probe) n = i + 1;
    setCurrent(n);
  };

  const zoom = (delta: number) =>
    setZoomIndex((i) => Math.min(ZOOM_STEPS.length - 1, Math.max(0, i + delta)));
  const fitWidth = () => setZoomIndex(ZOOM_STEPS.indexOf(1));

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "ArrowRight" || e.key === "PageDown") goTo(current + 1);
    else if (e.key === "ArrowLeft" || e.key === "PageUp") goTo(current - 1);
    else if (e.key === "+" || e.key === "=") zoom(1);
    else if (e.key === "-" || e.key === "_") zoom(-1);
    else if (e.key === "0") fitWidth();
    else return;
    e.preventDefault();
  };

  const total = sizes.length;
  const btn =
    "grid h-9 w-9 place-items-center rounded-lg border border-white/15 bg-white/10 text-white hover:bg-white/20 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer";

  return (
    // Keys work anywhere in the viewer (also right after clicking a toolbar button).
    <div
      className={`flex h-full w-full flex-col bg-neutral-900 ${className}`}
      onKeyDown={onKeyDown}
    >
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-2 py-1.5 text-white"
        role="toolbar"
        aria-label="PDF controls"
      >
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className={btn}
            onClick={() => goTo(current - 1)}
            disabled={!doc || current <= 1}
            aria-label="Previous page"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="min-w-[4.5rem] text-center text-xs tabular-nums" aria-live="polite">
            {doc ? (
              <>
                Page <span data-testid="pdf-page">{current}</span> /{" "}
                <span data-testid="pdf-pages">{total}</span>
              </>
            ) : (
              "Loading…"
            )}
          </span>
          <button
            type="button"
            className={btn}
            onClick={() => goTo(current + 1)}
            disabled={!doc || current >= total}
            aria-label="Next page"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className={btn}
            onClick={() => zoom(-1)}
            disabled={!doc || zoomIndex === 0}
            aria-label="Zoom out"
          >
            <Minus className="h-4 w-4" />
          </button>
          <span className="w-11 text-center text-xs tabular-nums" data-testid="pdf-zoom">
            {Math.round(ZOOM_STEPS[zoomIndex] * 100)}%
          </span>
          <button
            type="button"
            className={btn}
            onClick={() => zoom(1)}
            disabled={!doc || zoomIndex === ZOOM_STEPS.length - 1}
            aria-label="Zoom in"
          >
            <Plus className="h-4 w-4" />
          </button>
          <button
            type="button"
            className={`${btn} w-auto px-2 text-xs gap-1 flex`}
            onClick={fitWidth}
            disabled={!doc}
            aria-label="Fit to width"
          >
            <MoveHorizontal className="h-4 w-4" />
            <span className="hidden sm:inline">Fit</span>
          </button>
        </div>
      </div>

      <div
        ref={scrollRef}
        onScroll={onScroll}
        tabIndex={0}
        role="document"
        aria-label={`${title}, ${total ? `${total} pages` : "loading"}. Use the arrow keys to change page.`}
        className="relative min-h-0 flex-1 overflow-auto overscroll-contain outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
        style={{ touchAction: "pan-x pan-y pinch-zoom", WebkitOverflowScrolling: "touch" }}
        data-testid="pdf-scroll"
        // The site's smooth scrolling (Lenis) would otherwise take the wheel/touch and scroll the page.
        data-lenis-prevent=""
      >
        {!doc && (
          <div className="flex h-full items-center justify-center gap-2 text-sm text-white/70">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Opening the paper…
          </div>
        )}
        {doc &&
          sizes.map((s, i) => (
            <PdfPage
              key={i}
              doc={doc}
              number={i + 1}
              width={Math.floor(s.width * scale)}
              height={Math.floor(s.height * scale)}
              scale={scale}
              root={scrollRef}
              onFail={failOnce}
            />
          ))}
      </div>
    </div>
  );
}

function PdfPage({
  doc,
  number,
  width,
  height,
  scale,
  root,
  onFail,
}: {
  doc: PDFDocumentProxy;
  number: number;
  width: number;
  height: number;
  scale: number;
  root: React.RefObject<HTMLDivElement | null>;
  onFail: (reason: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), {
      root: root.current,
      rootMargin: "300px 0px",
    });
    io.observe(el);
    return () => io.disconnect();
  }, [root]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (!near) {
      // Off screen: free the bitmap.
      canvas.width = 0;
      canvas.height = 0;
      return;
    }
    let task: RenderTask | null = null;
    let cancelled = false;
    void doc
      .getPage(number)
      .then((p) => {
        if (cancelled) return;
        const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
        const viewport = p.getViewport({ scale: scale * ratio });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        task = p.render({ canvas, viewport });
        return task.promise;
      })
      .catch((err: unknown) => {
        if (cancelled || (err instanceof Error && err.name === "RenderingCancelledException"))
          return;
        onFail(err instanceof Error ? err.name : "render");
      });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, number, scale, near, onFail]);

  return (
    <canvas
      ref={canvasRef}
      data-page={number}
      aria-label={`Page ${number}`}
      className="mx-auto block bg-white shadow-lg"
      style={{ width, height, marginTop: PAGE_GAP, marginBottom: 0 }}
    />
  );
}
