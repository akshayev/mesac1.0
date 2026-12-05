/**
 * Long texts edited in the dashboard (about_intro, dept_summary, privacy_body, ...) shown as plain
 * paragraphs. A blank line starts a new paragraph; single line breaks are kept (whitespace-pre-line).
 * Everything is a React text node: no HTML, no markdown, no links, so whatever an editor types stays text.
 * Written without JSX so the Node tests can import it (scripts/tests/page-content.test.mjs).
 */
import { createElement, Fragment } from "react";

export function splitParagraphs(text: string | null | undefined): string[] {
  return String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .split(/\n[ \t]*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

export function Paragraphs({ text, className }: { text?: string | null; className?: string }) {
  return createElement(
    Fragment,
    null,
    splitParagraphs(text).map((p, i) =>
      createElement("p", { key: i, className: `whitespace-pre-line ${className ?? ""}`.trim() }, p),
    ),
  );
}
