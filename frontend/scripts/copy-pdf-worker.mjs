/**
 * Salin worker, font standar & cmaps pdf.js ke public/pdfjs/ (dijalankan otomatis setelah `npm install`).
 * Worker HARUS sama versinya dengan pustaka pdfjs-dist, karena itu disalin dari
 * node_modules — bukan diunduh dari CDN (aplikasi RS harus jalan tanpa internet).
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const src = path.join(path.dirname(require.resolve("pdfjs-dist/package.json")), "build", "pdf.worker.min.mjs");
const dir = path.resolve("public", "pdfjs");
fs.mkdirSync(dir, { recursive: true });
fs.copyFileSync(src, path.join(dir, "pdf.worker.min.mjs"));
// Font standar & CMap: dibutuhkan PDF dari alat lab/radiologi yang fontnya tidak tertanam
// atau memakai karakter non-Latin.
const pkgDir = path.dirname(require.resolve("pdfjs-dist/package.json"));
for (const sub of ["standard_fonts", "cmaps"]) {
  fs.cpSync(path.join(pkgDir, sub), path.join(dir, sub), { recursive: true });
}
const { version } = require("pdfjs-dist/package.json");
fs.writeFileSync(path.join(dir, "VERSION"), version);
console.log(`pdf.js worker ${version} → public/pdfjs/`);
