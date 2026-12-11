import { useCallback, useState } from "react";
import type { ArchiveDocument } from "@/types";
import { nextViewer, viewerOrder, type ViewerKind } from "@/lib/archive";

/** Which preview method is showing: null until the visitor taps; moves along viewerOrder on failure. */
export function usePreviewMode(doc: ArchiveDocument) {
  const [mode, setMode] = useState<ViewerKind | null>(null);
  const [fellBack, setFellBack] = useState(false);
  const start = useCallback(() => {
    setFellBack(false);
    setMode(viewerOrder(doc)[0] ?? null);
  }, [doc]);
  const fail = useCallback(
    (failed: ViewerKind) => {
      setMode((m) => (m === failed ? (nextViewer(doc, failed) ?? "link") : m));
      setFellBack(true);
    },
    [doc],
  );
  return { mode, fellBack, start, fail, close: () => setMode(null) };
}
