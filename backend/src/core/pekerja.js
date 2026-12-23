/**
 * PEKERJA LATAR BER-KUNCI — aman dijalankan pada BANYAK instans API (N2-32).
 *
 * Setiap putaran pekerja latar (setInterval di modul: kirim ulang SATUSEHAT, antrean BPJS,
 * notifikasi, rekonsiliasi pembayaran, dsb.) dibungkus jalankanPekerja():
 *
 *   setInterval(() => void jalankanPekerja('notifikasi', () => prosesAntrian(), { intervalMs }), intervalMs);
 *   // atau singkatnya:
 *   jadwalkanPekerja('notifikasi', 60_000, () => prosesAntrian());
 *
 *  1. Dalam proses: putaran yang sama tidak pernah tumpang-tindih (putaran berikutnya dilewati
 *     bila yang sebelumnya belum selesai).
 *  2. Antar-instans: kunci MySQL `GET_LOCK('<db>:pk:<nama>', 0)` — hanya SATU instans yang
 *     menjalankan putaran tsb; instans lain melewatinya (tidak menunggu). Kunci otomatis lepas
 *     bila proses/koneksi mati, sehingga instans lain mengambil alih pada putaran berikutnya
 *     (tidak perlu pemilihan leader terpisah). Nama kunci diberi awalan nama database agar dua
 *     database di server MySQL yang sama tidak saling mengunci.
 *  3. Kunci dipegang koneksi dari POOL KUNCI TERPISAH (bawaan 4 koneksi, PEKERJA_KONEKSI_KUNCI) —
 *     tidak pernah mengambil koneksi pool utama, sehingga pengaman kehabisan koneksi di
 *     db/pool.js tetap utuh.
 *  4. Status setiap putaran (mulai, sukses/gagal, galat, durasi, gagal beruntun) ditulis ke tabel
 *     `pekerja_latar` (migrasi 720) → metrik Prometheus, panel Konsol, dan alert "pekerja macet".
 *
 * Satu instans (perilaku bawaan sekarang): kunci selalu didapat → perilaku sama seperti sebelumnya.
 * Batasan: bila koneksi kunci putus DI TENGAH putaran, MySQL melepas kunci dan instans lain bisa
 * memulai putaran yang sama sebelum putaran pertama selesai. Karena itu pekerja tetap wajib
 * idempoten / mengklaim baris secara atomik (seperti yang sudah dilakukan pekerja yang ada).
 *
 * jalankanPekerja() TIDAK PERNAH melempar — galat dicatat ke console & `pekerja_latar`.
 */
import os from 'node:os';
import mysql from 'mysql2/promise';
import { env } from '../config/env.js';
import { query } from '../db/pool.js';

export const ID_INSTANS = `${os.hostname()}:${process.pid}`.slice(0, 100);

const MAKS_KONEKSI_KUNCI = Math.min(Math.max(Number(process.env.PEKERJA_KONEKSI_KUNCI) || 4, 1), 20);

/** @type {import('mysql2/promise').Pool | null} */
let poolKunci = null;
function ambilPoolKunci() {
  poolKunci ??= mysql.createPool({
    host: env.DB_HOST,
    port: env.DB_PORT,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    database: env.DB_NAME,
    connectionLimit: MAKS_KONEKSI_KUNCI,
    waitForConnections: true,
    queueLimit: 0,
    multipleStatements: false,
    charset: 'utf8mb4',
  });
  return poolKunci;
}

/** Tutup pool kunci (shutdown server / akhir tes). */
export async function tutupPekerja() {
  const p = poolKunci;
  poolKunci = null;
  if (p) await p.end().catch(() => {});
}

/** Nama kunci MySQL (≤ 64 karakter) — dihitung di SQL karena memakai DATABASE(). */
const SQL_NAMA_KUNCI = "LEFT(CONCAT(IFNULL(DATABASE(), ''), ':pk:', ?), 64)";
const NAMA_VALID = /^[a-z0-9][a-z0-9._:-]{0,59}$/;

/** Status dalam proses: nama → { berjalan, intervalMs, ... } */
const lokal = new Map();

function entri(nama) {
  let e = lokal.get(nama);
  if (!e) {
    e = { nama, intervalMs: null, berjalan: false, terakhirMulai: null, terakhirSukses: null, terakhirGagal: null, galat: null, durasiMs: null, dilewati: 0 };
    lokal.set(nama, e);
  }
  return e;
}

/**
 * Jalankan satu putaran pekerja dengan kunci lintas-instans.
 * @template T
 * @param {string} nama  huruf kecil/angka/`.-_:` (mis. 'satusehat', 'bi-agregat-6j')
 * @param {() => Promise<T>|T} fn
 * @param {{ kunci?: boolean, intervalMs?: number|null }} [opt]  kunci=false hanya untuk pekerja
 *        yang memang harus jalan di SETIAP instans (mis. pendengar lokal).
 * @returns {Promise<{ jalan: true, ok: true, hasil: T } | { jalan: true, ok: false, galat: string } | { jalan: false, alasan: 'BERJALAN'|'INSTANS_LAIN'|'KUNCI_GAGAL' }>}
 */
export async function jalankanPekerja(nama, fn, { kunci = true, intervalMs = null } = {}) {
  if (!NAMA_VALID.test(nama)) throw new Error(`Nama pekerja tidak valid: ${nama}`);
  const e = entri(nama);
  if (intervalMs) e.intervalMs = intervalMs;
  if (e.berjalan) {
    e.dilewati += 1;
    return { jalan: false, alasan: 'BERJALAN' };
  }
  e.berjalan = true;
  let conn = null;
  let dapatKunci = false;
  try {
    if (kunci) {
      try {
        conn = await ambilPoolKunci().getConnection();
        const [[r]] = await conn.query(`SELECT GET_LOCK(${SQL_NAMA_KUNCI}, 0) AS dapat`, [nama]);
        dapatKunci = Number(r?.dapat) === 1;
      } catch (err) {
        console.error(`[pekerja ${nama}] kunci gagal diambil:`, err.message);
        return { jalan: false, alasan: 'KUNCI_GAGAL' };
      }
      if (!dapatKunci) {
        e.dilewati += 1;
        return { jalan: false, alasan: 'INSTANS_LAIN' };
      }
    }
    const mulai = Date.now();
    e.terakhirMulai = new Date(mulai).toISOString();
    try {
      const hasil = await fn();
      e.durasiMs = Date.now() - mulai;
      e.terakhirSukses = new Date().toISOString();
      e.galat = null;
      await catatStatus(nama, { ok: true, durasiMs: e.durasiMs, intervalMs: e.intervalMs });
      return { jalan: true, ok: true, hasil };
    } catch (err) {
      e.durasiMs = Date.now() - mulai;
      e.terakhirGagal = new Date().toISOString();
      e.galat = String(err?.message ?? err).slice(0, 500);
      console.error(`[pekerja ${nama}] gagal:`, e.galat);
      await catatStatus(nama, { ok: false, durasiMs: e.durasiMs, intervalMs: e.intervalMs, galat: e.galat });
      return { jalan: true, ok: false, galat: e.galat };
    }
  } finally {
    if (conn) {
      if (dapatKunci) {
        try {
          await conn.query(`SELECT RELEASE_LOCK(${SQL_NAMA_KUNCI})`, [nama]);
          conn.release();
        } catch {
          conn.destroy(); // koneksi rusak — buang (kunci ikut lepas di sisi MySQL)
        }
      } else conn.release();
    }
    e.berjalan = false;
  }
}

/** Tulis status putaran ke `pekerja_latar` (best effort — tidak pernah melempar). */
async function catatStatus(nama, { ok, durasiMs, intervalMs, galat = null }) {
  try {
    const intervalDetik = intervalMs ? Math.max(1, Math.round(intervalMs / 1000)) : null;
    const s = ok ? 1 : 0;
    await query(
      `INSERT INTO pekerja_latar (nama, interval_detik, instans, terakhir_mulai, terakhir_selesai, terakhir_sukses, terakhir_gagal,
                                  galat_terakhir, durasi_ms, gagal_beruntun, jumlah_sukses, jumlah_gagal)
       VALUES (?, ?, ?, NOW(3) - INTERVAL ? MICROSECOND, NOW(3), IF(? = 1, NOW(3), NULL), IF(? = 1, NULL, NOW(3)), ?, ?, 1 - ?, ?, 1 - ?)
       ON DUPLICATE KEY UPDATE
         interval_detik   = COALESCE(VALUES(interval_detik), interval_detik),
         instans          = VALUES(instans),
         terakhir_mulai   = VALUES(terakhir_mulai),
         terakhir_selesai = VALUES(terakhir_selesai),
         terakhir_sukses  = IF(? = 1, VALUES(terakhir_sukses), terakhir_sukses),
         terakhir_gagal   = IF(? = 1, terakhir_gagal, VALUES(terakhir_gagal)),
         galat_terakhir   = IF(? = 1, galat_terakhir, VALUES(galat_terakhir)),
         durasi_ms        = VALUES(durasi_ms),
         gagal_beruntun   = IF(? = 1, 0, gagal_beruntun + 1),
         jumlah_sukses    = jumlah_sukses + ?,
         jumlah_gagal     = jumlah_gagal + 1 - ?`,
      [nama, intervalDetik, ID_INSTANS, Math.max(0, durasiMs) * 1000, s, s, galat, Math.min(durasiMs, 4_000_000_000), s, s, s, s, s, s, s, s, s],
    );
  } catch (err) {
    // Tabel belum ada (migrasi 720 belum dijalankan) → diam; galat lain dicatat sekali per menit.
    if (err.code !== 'ER_NO_SUCH_TABLE') logSekali(`status:${nama}`, `[pekerja ${nama}] status tidak tersimpan: ${err.message}`);
  }
}

const terakhirLog = new Map();
function logSekali(kunciLog, pesan) {
  const now = Date.now();
  if (now - (terakhirLog.get(kunciLog) ?? 0) < 60_000) return;
  terakhirLog.set(kunciLog, now);
  console.error(pesan);
}

/**
 * Jadwalkan pekerja berkala ber-kunci. Timer di-unref (tidak menahan proses).
 * @param {string} nama
 * @param {number} intervalMs
 * @param {() => Promise<any>|any} fn
 * @param {{ awalMs?: number|null, kunci?: boolean }} [opt] awalMs = jalankan sekali setelah jeda awal
 */
export function jadwalkanPekerja(nama, intervalMs, fn, { awalMs = null, kunci = true } = {}) {
  entri(nama).intervalMs = intervalMs;
  const tick = () => void jalankanPekerja(nama, fn, { kunci, intervalMs });
  const t = setInterval(tick, intervalMs);
  t.unref?.();
  if (awalMs != null) setTimeout(tick, awalMs).unref?.();
  return t;
}

/** Status pekerja di proses ini (untuk metrik & panel). */
export function statusPekerjaLokal() {
  return [...lokal.values()].map((e) => ({ ...e }));
}

/** Status pekerja lintas instans dari DB (urut nama). */
export async function statusPekerjaDb() {
  return query(
    `SELECT nama, interval_detik, instans, terakhir_mulai, terakhir_selesai, terakhir_sukses, terakhir_gagal, galat_terakhir,
            durasi_ms, gagal_beruntun, jumlah_sukses, jumlah_gagal,
            TIMESTAMPDIFF(SECOND, terakhir_sukses, NOW(3)) AS detik_sejak_sukses,
            TIMESTAMPDIFF(SECOND, terakhir_selesai, NOW(3)) AS detik_sejak_selesai,
            UNIX_TIMESTAMP(terakhir_sukses) AS sukses_epoch
       FROM pekerja_latar ORDER BY nama`,
  );
}
