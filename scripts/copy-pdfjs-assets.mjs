#!/usr/bin/env node
// Build step (part of "prebuild" and "predev"): copies what the PDF viewer loads at run time from
// node_modules/pdfjs-dist into public/pdfjs/ (gitignored), so it is served from this site:
//   public/pdfjs/standard_fonts/   the 14 standard PDF fonts (papers that don't embed their fonts)
//   public/pdfjs/wasm/             only the JavaScript image decoders (*_nowasm_fallback.js): the viewer
//                                  runs with useWasm: false, so the Content-Security-Policy needs no
//                                  'wasm-unsafe-eval'
// The PDF.js worker itself is bundled by Vite (a hashed file under /assets).

import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const PKG = dirname(require.resolve("pdfjs-dist/package.json"));
const OUT = join(ROOT, "public/pdfjs");

const plan = [
  ["standard_fonts", (name) => /\.(pfb|ttf)$|^LICENSE/.test(name)],
  ["wasm", (name) => /_nowasm_fallback\.js$|^LICENSE_(PDFJS_)?(JBIG2|OPENJPEG)$/.test(name)],
];

rmSync(OUT, { recursive: true, force: true });
let n = 0;
for (const [dir, keep] of plan) {
  const from = join(PKG, dir);
  if (!existsSync(from)) throw new Error(`pdfjs-dist has no ${dir}/ folder; check the version.`);
  mkdirSync(join(OUT, dir), { recursive: true });
  for (const name of readdirSync(from).filter(keep)) {
    copyFileSync(join(from, name), join(OUT, dir, name));
    n++;
  }
}
console.log(`pdfjs: copied ${n} files to public/pdfjs/`);
