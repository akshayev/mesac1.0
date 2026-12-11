#!/usr/bin/env node
// Writes scripts/fixtures/sample.pdf: a tiny 3-page PDF (A4, Helvetica, not embedded) used only by the
// browser test of the archive viewer (scripts/e2e/archive.e2e.mjs). Run: node scripts/fixtures/make-sample-pdf.mjs
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function samplePdf(pages = 3) {
  const objects = [];
  const add = (body) => objects.push(body) && objects.length;
  const catalog = add(""); // filled below
  const pagesObj = add("");
  const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const kids = [];
  for (let i = 1; i <= pages; i++) {
    const text = `BT /F1 36 Tf 72 720 Td (MESAC sample page ${i}) Tj ET\n0.9 0.6 0.1 rg 72 600 451 40 re f`;
    const content = add(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
    kids.push(
      add(
        `<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 595 842] /Contents ${content} 0 R /Resources << /Font << /F1 ${font} 0 R >> >> >>`,
      ),
    );
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objects[pagesObj - 1] =
    `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${pages} >>`;

  let out = "%PDF-1.4\n";
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const target = fileURLToPath(new URL("sample.pdf", import.meta.url));
  writeFileSync(target, samplePdf());
  console.log(`wrote ${target}`);
}
