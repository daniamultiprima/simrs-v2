/**
 * Generator nomor berurutan yang AMAN dari nomor ganda.
 *
 * Masalah di v1: nomor registrasi dibuat acak (generateId) sehingga bisa
 * bentrok, dan No. RM dihitung dengan SELECT MAX lalu +1 (dua petugas yang
 * mendaftar bersamaan bisa dapat nomor sama).
 *
 * Solusi: tabel `nomor_urut` dikunci baris-nya (SELECT ... FOR UPDATE) di
 * dalam transaksi, sehingga request bersamaan akan antre sebentar dan
 * masing-masing mendapat nomor unik.
 */
import { query } from '../db/pool.js';
import { formatDateCompact, romawi } from '../utils/date.js';

/**
 * Ambil nomor berikutnya untuk sebuah kunci.
 * WAJIB dipanggil di dalam transaction() dengan `conn` yang sama.
 * @returns {Promise<number>}
 */
export async function nextNumber(conn, kunci) {
  // INSERT ... ON DUPLICATE KEY UPDATE atomik + LAST_INSERT_ID(expr) trik MySQL:
  // satu statement, mengunci baris, dan langsung mengembalikan nilai baru.
  const result = await query(
    `INSERT INTO nomor_urut (kunci, nilai) VALUES (?, LAST_INSERT_ID(1))
     ON DUPLICATE KEY UPDATE nilai = LAST_INSERT_ID(nilai + 1)`,
    [kunci],
    conn,
  );
  return Number(result.insertId);
}

const pad = (n, len) => String(n).padStart(len, '0');

/** No. Rekam Medis 8 digit, mis. 00012345. Panjang bisa diatur dari pengaturan. */
export async function nextNoRM(conn, digit = 8) {
  return pad(await nextNumber(conn, 'RM'), digit);
}

/** No. registrasi per jenis per hari, mis. RJ-20261103-0001 */
export async function nextNoRegistrasi(conn, jenis, date = new Date()) {
  const tgl = formatDateCompact(date);
  const n = await nextNumber(conn, `REG-${jenis}-${tgl}`);
  return `${jenis}-${tgl}-${pad(n, 4)}`;
}

/** Nomor dokumen umum harian: PREFIX-YYYYMMDD-0001 (resep, order, tagihan, kwitansi). */
export async function nextDailyNo(conn, prefix, date = new Date()) {
  const tgl = formatDateCompact(date);
  const n = await nextNumber(conn, `${prefix}-${tgl}`);
  return `${prefix}-${tgl}-${pad(n, 4)}`;
}

/**
 * Nomor surat format administrasi: 001/SKS/RS/XI/2026
 * (urut per jenis per tahun, bulan dalam angka Romawi — v1 sempat terbalik).
 */
export async function nextNoSurat(conn, kodeJenis, kodeRS = 'RS', date = new Date()) {
  const tahun = date.getFullYear();
  const n = await nextNumber(conn, `SURAT-${kodeJenis}-${tahun}`);
  return `${pad(n, 3)}/${kodeJenis}/${kodeRS}/${romawi(date.getMonth() + 1)}/${tahun}`;
}
