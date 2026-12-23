/**
 * DATA WILAYAH ADMINISTRASI — impor & pembaruan otomatis (gratis).
 *
 * Sumber: github.com/cahyadsn/wilayah — data kode wilayah sesuai Kepmendagri
 * terbaru (No. 300.2.2-2138 & perubahannya 300.2.2-2430 Tahun 2025), lisensi MIT,
 * dirawat aktif. Kode bertitik ("11.01.01.2001") disimpan tanpa titik
 * ("1101012001") — format yang dipakai SATUSEHAT & formulir RME.
 *
 * Alur:
 *   1. Tabel kosong → impor SNAPSHOT bawaan (database/data/wilayah.sql.gz) —
 *      berfungsi tanpa internet, data langsung bisa dipilih.
 *   2. Berkala (mingguan) cek commit terbaru file sumber via GitHub API;
 *      bila SHA berbeda → unduh (dipatok ke SHA tsb) → validasi → upsert.
 *   3. Kode yang hilang dari sumber ditandai aktif = 0 (tidak dihapus karena
 *      masih dirujuk alamat pasien lama).
 *
 * Keamanan: URL sumber tetap (bukan input pengguna → tanpa SSRF), batas ukuran
 * & waktu unduh, validasi format setiap baris, dan pemeriksaan jumlah minimum
 * per tingkat sebelum menulis apa pun (file terpotong tidak akan merusak data).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { pool, query, queryOne } from '../../db/pool.js';
import { invalidasiCariWilayah } from './wilayah.cari.js';
import { jadwalkanPekerja } from '../../core/pekerja.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const SNAPSHOT_FILE = path.resolve(__dirname, '../../../database/data/wilayah.sql.gz');
export const SNAPSHOT_META = path.resolve(__dirname, '../../../database/data/wilayah.meta.json');

export const SUMBER = {
  nama: 'cahyadsn/wilayah (Kepmendagri 2025, MIT)',
  repo: 'cahyadsn/wilayah',
  file: 'db/wilayah.sql',
  url: 'https://github.com/cahyadsn/wilayah',
};
const UA = 'SIMRS-v2-wilayah-sync';
const MAKS_BYTE = 30 * 1024 * 1024;
const KUNCI = 'wilayah_sinkron';

/** Jumlah minimum per tingkat — di bawah ini file dianggap rusak/terpotong. */
const MINIMUM = { 1: 34, 2: 500, 3: 7000, 4: 80000 };

// -----------------------------------------------------------------------------
// PARSER
// -----------------------------------------------------------------------------
const BARIS = /^\('(\d{2}(?:\.\d{2}(?:\.\d{2}(?:\.\d{4})?)?)?)',\s*'((?:[^'\\]|\\.|'')*)'\)\s*[,;]?\s*$/;

/**
 * Ubah isi wilayah.sql menjadi baris [kode, nama, level, induk].
 * @returns {{ rows: [string,string,number,string|null][], jumlah: Record<number, number>, ditolak: number }}
 */
export function parseWilayahSql(text) {
  const rows = [];
  const jumlah = { 1: 0, 2: 0, 3: 0, 4: 0 };
  let ditolak = 0;
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.startsWith("('")) continue;
    const m = BARIS.exec(raw.trim());
    if (!m) {
      ditolak++;
      continue;
    }
    const seg = m[1].split('.');
    const level = seg.length;
    const kode = seg.join('');
    const induk = level === 1 ? null : seg.slice(0, -1).join('');
    const nama = m[2].replace(/''/g, "'").replace(/\\(.)/g, '$1').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!nama) {
      ditolak++;
      continue;
    }
    rows.push([kode, nama, level, induk]);
    jumlah[level]++;
  }
  return { rows, jumlah, ditolak };
}

export function validasiJumlah(jumlah) {
  for (const [lv, min] of Object.entries(MINIMUM)) {
    if ((jumlah[lv] ?? 0) < min) {
      throw new Error(`Data wilayah tidak lengkap (tingkat ${lv}: ${jumlah[lv] ?? 0} < ${min}) — impor dibatalkan`);
    }
  }
}

// -----------------------------------------------------------------------------
// STATUS (disimpan di tabel pengaturan)
// -----------------------------------------------------------------------------
export async function getStatus() {
  const row = await queryOne('SELECT nilai FROM pengaturan WHERE kunci = ?', [KUNCI]);
  const s = row ? (typeof row.nilai === 'string' ? JSON.parse(row.nilai) : row.nilai) : {};
  const hitung = await query('SELECT level, COUNT(*) AS n FROM wilayah WHERE aktif = 1 GROUP BY level');
  return {
    otomatis: s.otomatis ?? true,
    sumber: SUMBER,
    versi_sha: s.versi_sha ?? null,
    versi_tanggal: s.versi_tanggal ?? null,
    versi_catatan: s.versi_catatan ?? null,
    terakhir_cek: s.terakhir_cek ?? null,
    terakhir_sinkron: s.terakhir_sinkron ?? null,
    status: berjalan ? 'BERJALAN' : (s.status ?? 'BELUM'),
    pesan: s.pesan ?? null,
    jumlah: Object.fromEntries([1, 2, 3, 4].map((lv) => [lv, Number(hitung.find((h) => h.level === lv)?.n ?? 0)])),
  };
}

async function simpanStatus(patch) {
  const row = await queryOne('SELECT nilai FROM pengaturan WHERE kunci = ?', [KUNCI]);
  const lama = row ? (typeof row.nilai === 'string' ? JSON.parse(row.nilai) : row.nilai) : {};
  await query(
    'INSERT INTO pengaturan (kunci, nilai, is_publik) VALUES (?, ?, 0) ON DUPLICATE KEY UPDATE nilai = VALUES(nilai)',
    [KUNCI, JSON.stringify({ ...lama, ...patch })],
  );
}

export async function setOtomatis(otomatis) {
  await simpanStatus({ otomatis: Boolean(otomatis) });
}

// -----------------------------------------------------------------------------
// SUMBER ONLINE
// -----------------------------------------------------------------------------
/** Versi (commit) terbaru file sumber. */
export async function cekVersiTerbaru() {
  const url = `https://api.github.com/repos/${SUMBER.repo}/commits?path=${encodeURIComponent(SUMBER.file)}&per_page=1`;
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`GitHub API HTTP ${r.status}`);
  const [c] = await r.json();
  if (!c?.sha || !/^[0-9a-f]{40}$/.test(c.sha)) throw new Error('Respons GitHub tidak dikenali');
  return { sha: c.sha, tanggal: c.commit?.committer?.date ?? null, catatan: String(c.commit?.message ?? '').slice(0, 200) };
}

/** Unduh file sumber pada commit tertentu (dipatok SHA agar konsisten). */
export async function unduhSumber(sha) {
  const url = `https://raw.githubusercontent.com/${SUMBER.repo}/${sha}/${SUMBER.file}`;
  const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(120_000) });
  if (!r.ok) throw new Error(`Unduh data wilayah gagal (HTTP ${r.status})`);
  const panjang = Number(r.headers.get('content-length') ?? 0);
  if (panjang > MAKS_BYTE) throw new Error('File sumber terlalu besar');
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > MAKS_BYTE) throw new Error('File sumber terlalu besar');
  return buf.toString('utf8');
}

// -----------------------------------------------------------------------------
// IMPOR
// -----------------------------------------------------------------------------
/**
 * Upsert seluruh baris lalu nonaktifkan kode yang tidak ada lagi di sumber.
 * Dipanggil hanya setelah validasiJumlah() lolos.
 */
export async function imporBaris(rows) {
  const conn = await pool.getConnection();
  try {
    const [[{ t }]] = await conn.query('SELECT NOW() AS t');
    const BATCH = 2000;
    let berubah = 0;
    for (let i = 0; i < rows.length; i += BATCH) {
      const chunk = rows.slice(i, i + BATCH);
      const [r] = await conn.query(
        `INSERT INTO wilayah (kode, nama, level, induk_kode, aktif, diperbarui_at) VALUES ${chunk.map(() => '(?, ?, ?, ?, 1, ?)').join(', ')}
         ON DUPLICATE KEY UPDATE nama = VALUES(nama), level = VALUES(level), induk_kode = VALUES(induk_kode), aktif = 1, diperbarui_at = VALUES(diperbarui_at)`,
        chunk.flatMap((c) => [...c, t]),
      );
      berubah += r.affectedRows;
    }
    const [n] = await conn.query('UPDATE wilayah SET aktif = 0 WHERE aktif = 1 AND (diperbarui_at IS NULL OR diperbarui_at < ?)', [t]);
    invalidasiCariWilayah();
    return { diproses: rows.length, berubah, dinonaktifkan: n.affectedRows };
  } finally {
    conn.release();
  }
}

let berjalan = false;

/** Jalankan fn dengan kunci (antar-proses via GET_LOCK MySQL, dalam proses via flag). */
async function denganKunci(fn) {
  if (berjalan) throw new Error('Sinkronisasi wilayah sedang berjalan');
  berjalan = true;
  const conn = await pool.getConnection();
  try {
    const [[{ dapat }]] = await conn.query("SELECT GET_LOCK('simrs_wilayah_sync', 0) AS dapat");
    if (!dapat) throw new Error('Sinkronisasi wilayah sedang berjalan di server lain');
    try {
      return await fn();
    } finally {
      await conn.query("SELECT RELEASE_LOCK('simrs_wilayah_sync')");
    }
  } finally {
    conn.release();
    berjalan = false;
  }
}

/** Impor dari teks SQL (snapshot / file manual / unduhan). */
async function imporTeks(text, versi) {
  const { rows, jumlah, ditolak } = parseWilayahSql(text);
  validasiJumlah(jumlah);
  const hasil = await imporBaris(rows);
  await simpanStatus({
    versi_sha: versi?.sha ?? null,
    versi_tanggal: versi?.tanggal ?? null,
    versi_catatan: versi?.catatan ?? null,
    terakhir_sinkron: new Date().toISOString(),
    status: 'OK',
    pesan: `${rows.length.toLocaleString('id-ID')} wilayah diproses (${ditolak} baris ditolak, ${hasil.dinonaktifkan} kode dinonaktifkan)`,
  });
  return { ...hasil, jumlah, ditolak };
}

/** Impor snapshot bawaan (tanpa internet). */
export async function imporSnapshot() {
  return denganKunci(async () => {
    const text = zlib.gunzipSync(await fs.readFile(SNAPSHOT_FILE)).toString('utf8');
    let versi = null;
    try {
      versi = JSON.parse(await fs.readFile(SNAPSHOT_META, 'utf8'));
    } catch {
      /* meta opsional */
    }
    return imporTeks(text, versi);
  });
}

/** Impor dari file .sql lokal (mis. RS tanpa akses internet mengunduh manual). */
export async function imporFile(file) {
  return denganKunci(async () => imporTeks(await fs.readFile(file, 'utf8'), { sha: `manual-${Date.now()}`, tanggal: new Date().toISOString(), catatan: `File manual ${path.basename(file)}` }));
}

/**
 * Cek & perbarui dari sumber online.
 * @param {{ paksa?: boolean }} opt paksa = unduh walau versi sama
 */
export async function sinkronOnline({ paksa = false } = {}) {
  return denganKunci(async () => {
    try {
      const versi = await cekVersiTerbaru();
      const st = await getStatus();
      await simpanStatus({ terakhir_cek: new Date().toISOString() });
      if (!paksa && st.versi_sha === versi.sha && st.jumlah[1] > 0) {
        return { diperbarui: false, versi, pesan: 'Data wilayah sudah versi terbaru' };
      }
      const hasil = await imporTeks(await unduhSumber(versi.sha), versi);
      return { diperbarui: true, versi, ...hasil };
    } catch (err) {
      await simpanStatus({ status: 'GAGAL', pesan: String(err.message).slice(0, 300), terakhir_cek: new Date().toISOString() });
      throw err;
    }
  });
}

// -----------------------------------------------------------------------------
// PEKERJA OTOMATIS
// -----------------------------------------------------------------------------
const SEMINGGU = 7 * 24 * 3600_000;

/**
 * Data wilayah dianggap LENGKAP bila setiap tingkat memenuhi jumlah minimum
 * DAN pernah dimuat dari sumber resmi (punya versi). Database hasil migrasi v1
 * misalnya hanya berisi provinsi & kab/kota (tanpa kecamatan/kelurahan) dengan
 * nama kapital lama — dulu dianggap "sudah ada" sehingga snapshot tak pernah
 * dimuat dan pilihan kecamatan/kelurahan kosong.
 */
export async function wilayahLengkap() {
  const st = await getStatus();
  const cukup = Object.entries(MINIMUM).every(([lv, min]) => (st.jumlah[lv] ?? 0) >= min);
  return cukup && Boolean(st.versi_sha);
}

/** Isi/lengkapi tabel bila belum lengkap, lalu cek pembaruan bila sudah ≥ 7 hari. */
export async function jalankanPemeliharaan() {
  if (!(await wilayahLengkap())) {
    const h = await imporSnapshot();
    console.log(`✅ Data wilayah dimuat dari snapshot bawaan (${h.diproses.toLocaleString('id-ID')} baris)`);
  }
  const st = await getStatus();
  if (!st.otomatis) return;
  const terakhir = st.terakhir_cek ? Date.parse(st.terakhir_cek) : 0;
  if (Date.now() - terakhir < SEMINGGU) return;
  try {
    const h = await sinkronOnline();
    if (h.diperbarui) console.log(`✅ Data wilayah diperbarui ke versi ${h.versi.sha.slice(0, 7)} (${h.versi.tanggal})`);
  } catch (err) {
    console.warn('[wilayah] cek pembaruan gagal (akan dicoba lagi):', err.message);
  }
}

let timer = null;
export function startPekerjaWilayah() {
  if (timer || process.env.NODE_ENV === 'test') return;
  // Ber-kunci lintas instans (core/pekerja.js, N2-32); impor/sinkron tetap memakai kuncinya sendiri.
  // Putaran pertama 10 dtk setelah start (beri waktu server siap).
  timer = jadwalkanPekerja('wilayah-pemeliharaan', 12 * 3600_000, () => jalankanPemeliharaan(), { awalMs: 10_000 });
}
