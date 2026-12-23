/**
 * PENCARIAN KELURAHAN DI MEMORI (GET /lookup/wilayah/cari).
 *
 * Kotak "cari wilayah" di form pasien memanggil endpoint ini per ketikan. Versi SQL menggabung
 * 4 level wilayah (±84 rb kelurahan) lalu `CONCAT_WS(...) LIKE '%kata%'` → ±400 ms per ketikan.
 * Data wilayah hampir tidak pernah berubah (sinkron Kemendagri mingguan), jadi daftar lengkap
 * dimuat SEKALI (urut d.nama, c.nama menurut collation MySQL) lalu disaring di memori (±5–15 ms).
 *
 * Hasil sama dengan query SQL lama: setiap kata (≥ 2 huruf, maks 5) harus terkandung pada
 * "kelurahan kecamatan kabupaten provinsi" (tanpa beda huruf besar/kecil & aksen, seperti
 * collation utf8mb4_unicode_ci), urut: nama kelurahan berawalan kata pertama dulu, lalu nama.
 * Cache dikosongkan saat impor/sinkron wilayah (wilayah.service.js) dan kedaluwarsa 1 jam
 * (aman untuk multi-proses).
 */
import { query } from '../../db/pool.js';

const TTL_MS = 60 * 60_000;
let data = null; // { exp, rows: [{ row, teks, kel }] }
let memuat = null;

const normal = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

async function muat() {
  const rows = await query(
    `SELECT d.kode AS value, d.nama AS kelurahan, c.nama AS kecamatan, b.nama AS kabupaten, a.nama AS provinsi,
            c.kode AS kecamatan_kode, b.kode AS kabupaten_kode, a.kode AS provinsi_kode
       FROM wilayah d
       JOIN wilayah c ON c.kode = d.induk_kode
       JOIN wilayah b ON b.kode = c.induk_kode
       JOIN wilayah a ON a.kode = b.induk_kode
      WHERE d.level = 4 AND d.aktif = 1
      ORDER BY d.nama, c.nama`,
  );
  return {
    exp: Date.now() + TTL_MS,
    rows: rows.map((r) => ({ row: r, teks: normal([r.kelurahan, r.kecamatan, r.kabupaten, r.provinsi].filter((x) => x != null).join(' ')), kel: normal(r.kelurahan) })),
  };
}

async function indeks() {
  if (data && data.exp > Date.now()) return data;
  if (!memuat) {
    memuat = muat()
      .then((d) => (data = d))
      .finally(() => (memuat = null));
  }
  return memuat;
}

/** Kosongkan cache (dipanggil setelah impor/sinkron wilayah). */
export function invalidasiCariWilayah() {
  data = null;
}

/**
 * @param {string[]} kata kata kunci (sudah difilter ≥ 2 huruf, maks 5)
 * @param {number} [limit]
 */
export async function cariKelurahan(kata, limit = 30) {
  const { rows } = await indeks();
  const k = kata.map(normal);
  const awal = [];
  const lain = [];
  for (const x of rows) {
    if (!k.every((w) => x.teks.includes(w))) continue;
    // Urutan stabil: baris sudah urut (d.nama, c.nama) dari MySQL.
    (x.kel.startsWith(k[0]) ? awal : lain).push(x.row);
    if (awal.length >= limit) break;
  }
  return [...awal, ...lain].slice(0, limit);
}
