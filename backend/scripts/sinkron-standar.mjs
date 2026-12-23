/**
 * SINKRON STANDAR DATA: frontend/src/lib/standar/*.ts  →  backend/src/core/standar/*.js
 *
 * Aturan validasi & normalisasi standar data (NIK, telepon E.164, RT/RW, ISO 3166, …)
 * ditulis SEKALI di frontend (TypeScript) lalu dibangkitkan ke backend (JavaScript)
 * agar aturan di layar dan di API PERSIS sama.
 *
 *   node scripts/sinkron-standar.mjs          → tulis ulang salinan backend
 *   node scripts/sinkron-standar.mjs --cek    → hanya periksa (exit 1 bila ada yang usang)
 *
 * Berkas backend khusus (tidak dibangkitkan): src/core/standar/skema.js (Zod) & db.js.
 * Butuh paket `typescript` dari frontend/node_modules.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SUMBER = path.resolve(__dirname, '../../frontend/src/lib/standar');
const TUJUAN = path.resolve(__dirname, '../src/core/standar');
/** Berkas frontend yang khusus UI (tidak disalin). */
const KHUSUS_FRONTEND = new Set(['form.ts']);

/** Muat compiler TypeScript dari frontend. */
export function muatTypescript() {
  const req = createRequire(path.resolve(__dirname, '../../frontend/package.json'));
  return req('typescript');
}

/** Daftar berkas sumber yang disinkronkan. */
export function daftarSumber() {
  return fs
    .readdirSync(SUMBER)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !KHUSUS_FRONTEND.has(f))
    .sort();
}

/** Ubah satu berkas TS menjadi JS backend (import relatif diberi akhiran .js). */
export function transpil(ts, namaBerkas, isi) {
  const out = ts.transpileModule(isi, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, removeComments: false, verbatimModuleSyntax: false },
    fileName: namaBerkas,
  }).outputText;
  const kepala = `// BERKAS HASIL SINKRON dari frontend/src/lib/standar/${namaBerkas} — JANGAN DIEDIT LANGSUNG.\n// Ubah sumbernya lalu jalankan: node scripts/sinkron-standar.mjs\n`;
  return kepala + out.replace(/from "(\.\/[a-z0-9-]+)"/g, "from '$1.js'").replace(/\r\n/g, '\n');
}

/** Hasil transpil semua berkas: [{ nama, js }]. */
export function bangkitkan() {
  const ts = muatTypescript();
  return daftarSumber().map((f) => ({ nama: f.replace(/\.ts$/, '.js'), js: transpil(ts, f, fs.readFileSync(path.join(SUMBER, f), 'utf8')) }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cek = process.argv.includes('--cek');
  fs.mkdirSync(TUJUAN, { recursive: true });
  let usang = 0;
  for (const { nama, js } of bangkitkan()) {
    const p = path.join(TUJUAN, nama);
    const lama = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
    if (lama === js) continue;
    usang++;
    if (cek) console.log(`✖ usang: src/core/standar/${nama}`);
    else {
      fs.writeFileSync(p, js);
      console.log(`✔ ${nama}`);
    }
  }
  if (cek && usang) process.exit(1);
  console.log(usang ? (cek ? '' : `✅ ${usang} berkas diperbarui.`) : '✅ Salinan standar backend sudah sesuai.');
}
