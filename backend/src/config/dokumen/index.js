/**
 * REGISTRI DOKUMEN CETAK — sumber pengetahuan tunggal "dokumen apa saja yang bisa dicetak".
 *
 * Setiap berkas `NN-<kategori>.js` di folder ini mengekspor:
 *   export default { kategori: 'Rekam Medis', dokumen: [ { ...entri } ] }
 *
 * Entri dokumen:
 *   kode      : kunci unik (biasanya = segmen rute /cetak/<kode>/...)
 *   nama      : nama tampilan di Super Admin → Format Dokumen & Ekspor
 *   rute      : pola rute halaman cetak, mis. '/cetak/resume/[id]' ([x] = segmen bebas)
 *   komponen  : 'PrintDocument' (bawaan; dokumen ber-kop) | 'NarrowPrint' (struk/kartu/gelang/label)
 *               | 'Layar' (halaman aplikasi yang dicetak langsung — hanya kertas/orientasi/margin)
 *   kertas    : kode katalog (config/dokumen/kertas.js) | null = ikut Pengaturan → Dokumen → Ukuran kertas
 *   orientasi : 'potret' | 'lanskap'
 *   kop       : tampilkan kop surat (bawaan: true untuk lembar ≥ B5 di PrintDocument)
 *   judul     : judul bawaan (informasi; '' = dinamis dari datanya)
 *   ttd       : peran penanda tangan yang dirender dokumen (teks `role` di <Signature>/<TtdKolom>)
 *   bagian    : bagian opsional yang bisa disembunyikan [{ kode, label, bawaan? }] (komponen
 *               membungkusnya dengan <Bagian kode="...">)
 *   salinan   : saran jumlah rangkap
 *   label     : { jumlah, maks } — jumlah label per cetak (stiker/label)
 *   catatan   : keterangan untuk admin
 *
 * Konfigurasi per RS disimpan di tabel `format_dokumen` (modules/format-dokumen) dan
 * DIGABUNG di atas nilai bawaan ini + pengaturan global grup `dokumen`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { KERTAS } from './kertas.js';

const dir = path.dirname(fileURLToPath(import.meta.url));
const KOMPONEN = new Set(['PrintDocument', 'NarrowPrint', 'Layar']);

const berkas = fs.readdirSync(dir).filter((f) => /^\d+-[\w-]+\.js$/.test(f)).sort();
const daftar = [];
for (const f of berkas) {
  const mod = (await import(pathToFileURL(path.join(dir, f)).href)).default;
  for (const d of mod.dokumen) daftar.push(normalisasi(d, mod.kategori, f));
}

function normalisasi(d, kategori, sumber) {
  const komponen = d.komponen ?? 'PrintDocument';
  if (!KOMPONEN.has(komponen)) throw new Error(`config/dokumen/${sumber}: komponen "${komponen}" tidak dikenal (${d.kode})`);
  if (d.kertas != null && !KERTAS[d.kertas]) throw new Error(`config/dokumen/${sumber}: kertas "${d.kertas}" tidak ada di katalog (${d.kode})`);
  if (!/^[a-z0-9-]{2,60}$/.test(d.kode ?? '')) throw new Error(`config/dokumen/${sumber}: kode dokumen tidak valid "${d.kode}"`);
  const k = d.kertas ? KERTAS[d.kertas] : KERTAS.A4;
  return {
    kode: d.kode,
    nama: d.nama,
    kategori: d.kategori ?? kategori,
    rute: d.rute ?? [],
    komponen,
    kertas: d.kertas ?? null,
    orientasi: d.orientasi ?? 'potret',
    kop: d.kop ?? (komponen === 'PrintDocument' && k.jenis === 'lembar' && k.lebar >= 176),
    judul: d.judul ?? '',
    ttd: d.ttd ?? [],
    bagian: (d.bagian ?? []).map((b) => ({ kode: b.kode, label: b.label, bawaan: b.bawaan ?? true })),
    salinan: d.salinan ?? 1,
    label: d.label ?? null,
    catatan: d.catatan ?? '',
  };
}

const kodeGanda = daftar.map((d) => d.kode).filter((k, i, a) => a.indexOf(k) !== i);
if (kodeGanda.length) throw new Error(`config/dokumen: kode dokumen ganda: ${kodeGanda.join(', ')}`);

/** Semua dokumen terdaftar (urut kategori berkas). */
export const REGISTRI_DOKUMEN = Object.freeze(daftar);
export const DOKUMEN = new Map(daftar.map((d) => [d.kode, d]));

const pola = daftar
  .flatMap((d) => d.rute.map((r) => ({ d, seg: r.split('/').filter(Boolean) })))
  .map((p) => ({ ...p, dinamis: p.seg.filter((s) => s.startsWith('[')).length }))
  // Paling spesifik dulu: segmen statis lebih banyak menang ("/cetak/akuntansi/neraca-saldo").
  .sort((a, b) => a.dinamis - b.dinamis || b.seg.length - a.seg.length);

/** Cari dokumen dari pathname halaman (mis. "/cetak/resume/12"). */
export function dokumenDariRute(pathname) {
  const seg = String(pathname ?? '')
    .split('?')[0]
    .split('/')
    .filter(Boolean);
  for (const p of pola) {
    if (p.seg.length !== seg.length) continue;
    if (p.seg.every((s, i) => s.startsWith('[') || s === seg[i])) return p.d;
  }
  return null;
}
