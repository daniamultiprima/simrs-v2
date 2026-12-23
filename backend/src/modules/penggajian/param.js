/**
 * Parameter penggajian (gaji_parameter) dengan cache singkat.
 * Dipakai juga oleh modul SDM (lembur, toleransi presensi, aturan jadwal).
 */
import { query } from '../../db/pool.js';

let cache = null;
let cacheAt = 0;

/** @returns {Promise<Record<string, number>>} */
export async function getParam(conn) {
  if (!conn && cache && Date.now() - cacheAt < 30_000) return cache;
  const rows = await query('SELECT kunci, nilai FROM gaji_parameter', [], conn);
  const p = Object.fromEntries(rows.map((r) => [r.kunci, Number(r.nilai)]));
  if (!conn) {
    cache = p;
    cacheAt = Date.now();
  }
  return p;
}

export function invalidateParam() {
  cache = null;
}

/** Tabel TER lengkap (jarang berubah). */
let terCache = null;
export async function getTER(conn) {
  if (terCache && !conn) return terCache;
  const rows = await query('SELECT kategori, batas_bawah, batas_atas, tarif_persen FROM gaji_ter ORDER BY kategori, batas_bawah', [], conn);
  terCache = rows.map((r) => ({ ...r, batas_bawah: Number(r.batas_bawah), batas_atas: r.batas_atas == null ? null : Number(r.batas_atas), tarif_persen: Number(r.tarif_persen) }));
  return terCache;
}
export function invalidateTER() {
  terCache = null;
}

/**
 * Upah sebulan pegawai = jumlah komponen tetap yang menjadi dasar BPJS/lembur
 * (gaji pokok + tunjangan tetap).
 */
export async function upahDasar(pegawaiId, conn) {
  const [r] = await query(
    `SELECT COALESCE(SUM(gkp.nominal), 0) AS upah FROM gaji_komponen_pegawai gkp
       JOIN gaji_komponen k ON k.id = gkp.komponen_id
      WHERE gkp.pegawai_id = ? AND k.aktif = 1 AND k.jenis = 'PENDAPATAN' AND k.dasar_bpjs = 1`,
    [pegawaiId],
    conn,
  );
  return Number(r.upah);
}
