/**
 * Koneksi database MySQL (connection pool) + helper query.
 *
 * ATURAN PENTING (keamanan):
 *   Selalu gunakan placeholder `?` untuk nilai dari pengguna.
 *     ✅ query('SELECT * FROM pasien WHERE id = ?', [id])
 *     ❌ query(`SELECT * FROM pasien WHERE id = ${id}`)   ← rawan SQL injection
 *   Untuk nama kolom/tabel dinamis (mis. sort), WAJIB pakai whitelist.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import mysql from 'mysql2/promise';
import { env } from '../config/env.js';

export const pool = mysql.createPool({
  host: env.DB_HOST,
  port: env.DB_PORT,
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  database: env.DB_NAME,
  connectionLimit: env.DB_POOL_SIZE,
  waitForConnections: true,
  queueLimit: 0,
  charset: 'utf8mb4',
  timezone: env.DB_TIMEZONE,
  // Kembalikan DATE/DATETIME sebagai string agar tidak bergeser zona waktu
  // saat dikirim ke frontend (mis. tanggal lahir jadi mundur 1 hari).
  dateStrings: true,
  // DECIMAL dikembalikan sebagai number (aman untuk nilai rupiah < 9 triliun).
  decimalNumbers: true,
  // Tidak mengizinkan multi statement → mencegah serangan "; DROP TABLE".
  multipleStatements: false,
  namedPlaceholders: false,
});

// Samakan zona waktu SESI MySQL dengan zona waktu RS. Tanpa ini, NOW() dan
// DEFAULT CURRENT_TIMESTAMP mengikuti jam server MySQL (sering UTC di Linux)
// sehingga waktu daftar/bayar bisa bergeser 7 jam.
pool.pool.on('connection', (conn) => {
  conn.query(`SET time_zone = '${env.DB_TIMEZONE}'`);
});

/**
 * Jalankan query dan kembalikan baris hasil.
 * @param {string} sql
 * @param {any[]} [params]
 * @param {import('mysql2/promise').PoolConnection} [conn] koneksi transaksi (opsional)
 */
export async function query(sql, params = [], conn = pool) {
  const [rows] = await conn.query(sql, params);
  return rows;
}

/** Ambil satu baris (atau null). */
export async function queryOne(sql, params = [], conn = pool) {
  const rows = await query(sql, params, conn);
  return rows[0] ?? null;
}

/**
 * Jalankan beberapa query dalam satu TRANSAKSI.
 * Jika ada error di tengah jalan, semua perubahan dibatalkan (rollback)
 * sehingga data tidak setengah tersimpan.
 *
 * @example
 *   await transaction(async (conn) => {
 *     await query('INSERT ...', [...], conn);
 *     await query('UPDATE ...', [...], conn);
 *   });
 */
export async function transaction(callback) {
  // Transaksi bersarang (transaction() di dalam callback transaksi lain) tidak memakai slot baru.
  if (dalamTransaksi.getStore()) return transaksiTanpaSlot(callback);
  await ambilSlot();
  try {
    return await dalamTransaksi.run(true, () => transaksiTanpaSlot(callback));
  } finally {
    lepasSlot();
  }
}

// ---- Pengaman kehabisan koneksi (pool starvation) -----------------------------------
// Banyak kode di dalam transaksi masih memanggil query() TANPA `conn` (mis. getSetting saat cache
// pengaturan kedaluwarsa, lookup master). Bila jumlah transaksi bersamaan = ukuran pool, semua
// koneksi dipegang transaksi yang menunggu koneksi ke-(N+1) → SELURUH server macet permanen
// (terbukti pada uji 20 resep bersamaan dengan pool 20). Karena itu jumlah transaksi bersamaan
// dibatasi agar selalu tersisa beberapa koneksi untuk query non-transaksi; transaksi berlebih
// antre sebentar di memori (FIFO), bukan menahan koneksi.
const CADANGAN = Math.min(Math.max(2, Math.ceil(env.DB_POOL_SIZE / 5)), Math.max(0, env.DB_POOL_SIZE - 1));
const MAKS_TRANSAKSI = Math.max(1, env.DB_POOL_SIZE - CADANGAN);
const dalamTransaksi = new AsyncLocalStorage();
let transaksiAktif = 0;
const antreTransaksi = [];
function ambilSlot() {
  if (transaksiAktif < MAKS_TRANSAKSI) {
    transaksiAktif += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => antreTransaksi.push(resolve));
}
function lepasSlot() {
  const berikut = antreTransaksi.shift();
  if (berikut) berikut(); // slot langsung diteruskan ke antrean berikutnya
  else transaksiAktif -= 1;
}

/**
 * Statistik pool & pembatas transaksi (metrik observabilitas, core/metrik.js). Membaca struktur
 * internal mysql2 secara defensif — bila berubah di versi lain, nilainya null (bukan galat).
 */
export function statistikPool() {
  const p = pool.pool;
  const n = (v) => (Array.isArray(v) ? v.length : typeof v?.length === 'number' ? v.length : null);
  return {
    batas: env.DB_POOL_SIZE,
    total: n(p?._allConnections),
    bebas: n(p?._freeConnections),
    antre: n(p?._connectionQueue),
    transaksi_aktif: transaksiAktif,
    transaksi_antre: antreTransaksi.length,
    transaksi_maks: MAKS_TRANSAKSI,
  };
}

async function transaksiTanpaSlot(callback) {
  const conn = await pool.getConnection();
  // Antrean fungsi yang dijalankan setelah commit (lihat core/events.js → onCommit).
  conn.__afterCommit = [];
  try {
    await conn.beginTransaction();
    const result = await callback(conn);
    await conn.commit();
    const after = conn.__afterCommit;
    conn.__afterCommit = null;
    for (const fn of after) setImmediate(fn);
    return result;
  } catch (err) {
    // Rollback yang gagal (mis. koneksi putus) tidak boleh menutupi galat aslinya.
    await conn.rollback().catch((e) => console.error('[db] rollback gagal:', e.message));
    throw err;
  } finally {
    conn.__afterCommit = null;
    conn.release();
  }
}

/** Cek koneksi saat start-up. */
export async function pingDatabase() {
  const conn = await pool.getConnection();
  try {
    await conn.ping();
  } finally {
    conn.release();
  }
}
