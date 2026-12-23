/**
 * KONVERSI TABEL LMS WHO → JSON ringkas (dijalankan SEKALI oleh pengembang; hasilnya di-commit).
 *
 * Sumber resmi (dipelihara WHO, Department of Nutrition and Food Safety):
 *  - WHO Child Growth Standards 2006 (0–60 bulan), paket R `anthro`:
 *      https://github.com/WorldHealthOrganization/anthro/tree/b776d8a12b1c97369c748b561159fd2ec4f4db58/data-raw/growthstandards
 *      weianthro.txt (BB/U, per hari) · lenanthro.txt (PB-TB/U, per hari) · wflanthro.txt (BB/PB, per 0,1 cm)
 *      wfhanthro.txt (BB/TB, per 0,1 cm) · bmianthro.txt (IMT/U, per hari) · hcanthro.txt (LK/U, per hari)
 *      acanthro.txt (LiLA/U, hari 91–1826)
 *  - WHO Growth Reference 2007 (5–19 tahun), paket R `anthroplus`:
 *      https://github.com/WorldHealthOrganization/anthroplus/tree/7cfcdb39026e9a55de55732bc3cf14c82261bcf7/data-raw/growthstandards
 *      wfawho2007.txt (BB/U 60–121 bln) · hfawho2007.txt (TB/U 60–229 bln) · bfawho2007.txt (IMT/U 60–229 bln)
 *  Tabel yang sama dengan unduhan di https://www.who.int/tools/child-growth-standards/standards dan
 *  https://www.who.int/tools/growth-reference-data-for-5to19-years (WHO Anthro / AnthroPlus).
 *
 * Pemakaian (berkas .txt diunduh ke folder terpisah lebih dulu):
 *   node src/modules/tumbuh-kembang/data/konversi-lms.mjs <folder-berisi-txt>
 * Keluaran: data/who-lms.json — { meta, tabel: { <kode>: { x, mulai, langkah, lms: { "1": [[L,M,S],…], "2": … } } } }
 *   sex 1 = laki-laki, 2 = perempuan (kode WHO). Indeks baris = round((x − mulai) / langkah).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ANTHRO = 'https://github.com/WorldHealthOrganization/anthro/blob/b776d8a12b1c97369c748b561159fd2ec4f4db58/data-raw/growthstandards/';
const PLUS = 'https://github.com/WorldHealthOrganization/anthroplus/blob/7cfcdb39026e9a55de55732bc3cf14c82261bcf7/data-raw/growthstandards/';

const DAFTAR = [
  { kode: 'bb_u', file: 'weianthro.txt', sumber: ANTHRO, x: 'hari', langkah: 1 },
  { kode: 'tb_u', file: 'lenanthro.txt', sumber: ANTHRO, x: 'hari', langkah: 1 },
  { kode: 'imt_u', file: 'bmianthro.txt', sumber: ANTHRO, x: 'hari', langkah: 1 },
  { kode: 'lk_u', file: 'hcanthro.txt', sumber: ANTHRO, x: 'hari', langkah: 1 },
  { kode: 'lila_u', file: 'acanthro.txt', sumber: ANTHRO, x: 'hari', langkah: 1 },
  { kode: 'bb_pb', file: 'wflanthro.txt', sumber: ANTHRO, x: 'cm', langkah: 0.1 },
  { kode: 'bb_tb', file: 'wfhanthro.txt', sumber: ANTHRO, x: 'cm', langkah: 0.1 },
  { kode: 'bb_u_2007', file: 'wfawho2007.txt', sumber: PLUS, x: 'bulan', langkah: 1 },
  { kode: 'tb_u_2007', file: 'hfawho2007.txt', sumber: PLUS, x: 'bulan', langkah: 1 },
  { kode: 'imt_u_2007', file: 'bfawho2007.txt', sumber: PLUS, x: 'bulan', langkah: 1 },
];

const dir = process.argv[2];
if (!dir) {
  console.error('Pemakaian: node konversi-lms.mjs <folder-berisi-txt>');
  process.exit(1);
}

const tabel = {};
for (const d of DAFTAR) {
  const baris = fs.readFileSync(path.join(dir, d.file), 'utf8').split(/\r?\n/).filter((b) => b.trim());
  const kepala = baris.shift().split('\t');
  if (kepala[0] !== 'sex' || kepala[2] !== 'l' || kepala[3] !== 'm' || kepala[4] !== 's') throw new Error(`${d.file}: kolom tak terduga ${kepala}`);
  const lms = { 1: [], 2: [] };
  let mulai = null;
  for (const b of baris) {
    const [sex, x, l, m, s] = b.split('\t');
    const xs = Number(x);
    if (mulai === null) mulai = xs;
    const arr = lms[sex];
    if (!arr) throw new Error(`${d.file}: sex ${sex}`);
    const harusIdx = Math.round((xs - mulai) / d.langkah);
    if (harusIdx !== arr.length) throw new Error(`${d.file}: x ${xs} sex ${sex} tidak berurutan (idx ${harusIdx} ≠ ${arr.length})`);
    const v = [Number(l), Number(m), Number(s)];
    if (!v.every(Number.isFinite) || v[1] <= 0 || v[2] <= 0) throw new Error(`${d.file}: nilai LMS tidak valid pada ${b}`);
    arr.push(v);
  }
  if (lms[1].length !== lms[2].length) throw new Error(`${d.file}: jumlah baris L/P berbeda`);
  tabel[d.kode] = { file: d.file, sumber: d.sumber + d.file, x: d.x, mulai, langkah: d.langkah, akhir: Number((mulai + (lms[1].length - 1) * d.langkah).toFixed(1)), lms };
}

const out = {
  meta: {
    keterangan: 'Parameter LMS WHO Child Growth Standards 2006 (0–60 bln) & WHO Growth Reference 2007 (5–19 th). sex 1 = L, 2 = P.',
    dibuat: new Date().toISOString().slice(0, 10),
    rumus: 'z = ((y/M)^L − 1) / (L·S); indikator berbasis berat memakai penyesuaian WHO untuk |z| > 3',
  },
  tabel,
};
const tujuan = path.join(path.dirname(fileURLToPath(import.meta.url)), 'who-lms.json');
fs.writeFileSync(tujuan, JSON.stringify(out));
console.log(`Tulis ${tujuan} (${(fs.statSync(tujuan).size / 1024).toFixed(0)} KB):`, Object.entries(tabel).map(([k, t]) => `${k} ${t.mulai}–${t.akhir} ${t.x}`).join(' · '));
