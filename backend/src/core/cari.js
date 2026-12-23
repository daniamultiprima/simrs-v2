/**
 * PENCARIAN CEPAT untuk tabel besar (pasien ratusan ribu baris).
 *
 * Pola `nama LIKE '%teks%'` / `no_rm LIKE '%123'` tidak bisa memakai indeks B-tree secara
 * langsung sehingga dulu SETIAP ketikan memindai seluruh baris pasien yang lebar (±0,5–3 dtk
 * pada 200 rb pasien, tergantung isi buffer pool).
 *
 *  - Nama   → indeks sempit (nama, deleted_at) dipindai sebagai indeks PENUTUP: LIKE yang sama
 *             dievaluasi pada ±10 MB indeks, bukan ±150 MB baris tabel; baris lengkap baru
 *             diambil untuk 20 id hasil (deferred join). Hasil identik dengan sebelumnya.
 *             (FULLTEXT ngram sempat diuji: pencarian frasa justru 1,5 dtk karena bigram umum
 *             seperti "an" muncul di >100 rb nama — lihat docs/PERFORMA.md.)
 *  - No. RM → kolom tersembunyi `no_rm_balik` = REVERSE(no_rm) berindeks: akhiran "%123"
 *             menjadi awalan "321%" (range scan indeks).
 *
 * Bila indeks/kolom belum ada (migrasi 580/581 belum dijalankan) fungsi otomatis kembali ke
 * pola lama — hasil tetap benar, hanya lebih lambat.
 */
import { queryOne } from '../db/pool.js';

/** Cache keberadaan indeks (positif permanen, negatif dicek ulang tiap 60 dtk). */
const adaCache = new Map();
export async function adaIndeks(tabel, indeks) {
  const kunci = `${tabel}.${indeks}`;
  const c = adaCache.get(kunci);
  if (c && (c.ada || c.exp > Date.now())) return c.ada;
  let hasil = false;
  try {
    hasil = Boolean(
      await queryOne('SELECT 1 AS x FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1', [tabel, indeks]),
    );
  } catch {
    hasil = false;
  }
  adaCache.set(kunci, { ada: hasil, exp: Date.now() + 60_000 });
  return hasil;
}

/**
 * Kondisi SQL "No. RM berakhiran digit" (setara `p.no_rm LIKE '%123'`).
 * @param {string} alias alias tabel pasien, mis. 'p'
 * @param {string} digit hanya angka
 */
export async function kondisiAkhiranRm(alias, digit) {
  if (!/^\d+$/.test(digit)) throw new Error('kondisiAkhiranRm: hanya angka');
  if (!(await adaIndeks('pasien', 'idx_pasien_rm_balik'))) return { sql: `${alias}.no_rm LIKE ?`, params: [`%${digit}`] };
  return { sql: `${alias}.no_rm_balik LIKE ?`, params: [`${[...digit].reverse().join('')}%`] };
}
