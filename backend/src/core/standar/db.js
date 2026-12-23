/**
 * Pemeriksaan standar data yang butuh DATABASE (khusus backend).
 * Hasilnya PERINGATAN (bukan galat) — data tetap boleh disimpan.
 */
import { queryOne } from '../../db/pool.js';
import { parseNik, cekNikKonsisten } from './index.js';

/**
 * Kab/kota & kecamatan pada NIK ada di tabel wilayah Kemendagri?
 * Tidak ada → peringatan (kode lama sebelum pemekaran tetap sah di NIK).
 */
export async function cekWilayahNik(nik, conn) {
  const info = parseNik(nik);
  if (!info.valid) return [];
  const r = await queryOne(
    'SELECT (SELECT COUNT(*) FROM wilayah WHERE kode = ?) AS kab, (SELECT COUNT(*) FROM wilayah WHERE kode = ?) AS kec, (SELECT COUNT(*) FROM wilayah) AS total',
    [info.kabkota, info.kecamatan],
    conn,
  );
  if (!r || !r.total) return []; // tabel wilayah belum diisi → lewati
  if (!r.kab) return [`Kode kabupaten/kota pada NIK (${info.kabkota}) tidak ada di data wilayah Kemendagri terbaru — periksa NIK (bisa karena pemekaran)`];
  if (!r.kec) return [`Kode kecamatan pada NIK (${info.kecamatan}) tidak ada di data wilayah Kemendagri terbaru — periksa NIK (bisa karena pemekaran)`];
  return [];
}

/** Semua peringatan NIK untuk satu orang: konsistensi tanggal lahir/jenis kelamin + wilayah. */
export async function peringatanNik(nik, data = {}, conn) {
  if (!nik) return [];
  return [...cekNikKonsisten(nik, data), ...(await cekWilayahNik(nik, conn))];
}
