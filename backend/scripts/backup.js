/**
 * BACKUP TERENKRIPSI — database + folder uploads.
 *
 *   npm run backup                    (jadwalkan harian — lihat docs/KEAMANAN.md)
 *   npm run backup -- --simpan        backup pengaman sebelum migrasi/upgrade — dikecualikan dari rotasi
 *   npm run backup -- --binlog        backup INKREMENTAL binlog (jadwalkan tiap 5–15 menit) — dasar
 *                                     PITR (point-in-time recovery), lihat docs/HA-DR.md
 *
 * Alur: mysqldump → gzip → AES-256-GCM → file .enc di BACKUP_DIR
 *  - Kunci dari BACKUP_KEY (.env), BERBEDA dari APP_KEY. Simpan salinan BACKUP_KEY
 *    di tempat aman terpisah (brankas) — tanpa kunci, backup tidak bisa dipulihkan.
 *  - Password database dikirim lewat environment MYSQL_PWD (tidak terlihat di daftar proses).
 *  - Tag GCM menjamin file tidak diubah (restore menolak file rusak/dimanipulasi).
 *  - Rotasi: harian 14, mingguan (Minggu) 8, bulanan (tgl 1) 12.
 *  - Status terakhir ditulis ke BACKUP_DIR/status.json (tampil di menu Keamanan → Backup).
 *
 * Format file: "SIMRSBK1" | salt(16) | iv(12) | ciphertext… | authTag(16)
 *
 * Variabel .env:
 *   BACKUP_KEY=<string acak ≥ 32 karakter>   (wajib)
 *   BACKUP_DIR=D:/backup-simrs                 (default ./backups — sebaiknya disk lain / NAS)
 *   MYSQLDUMP_PATH=C:/laragon/bin/mysql/mysql-8.4.3-winx64/bin/mysqldump.exe   (default "mysqldump")
 *   MYSQLBINLOG_PATH=…/bin/mysqlbinlog.exe   (default "mysqlbinlog", hanya untuk --binlog)
 *   BACKUP_BINLOG=true                        (PITR: sertakan koordinat binlog di backup penuh)
 *   BACKUP_BINLOG_HARI=35                     (masa simpan salinan binlog terenkripsi)
 *
 * BINLOG (N2-32): bila server MySQL menyalakan binary log (log_bin=ON), backup penuh menyertakan
 * koordinat binlog yang konsisten (mysqldump --source-data=2, komentar di kepala dump) dan mode
 * --binlog menyalin setiap berkas binlog yang SUDAH DITUTUP (setelah FLUSH BINARY LOGS) lewat
 * `mysqlbinlog --read-from-remote-server --raw`, lalu gzip → AES-256-GCM (format sama) ke
 * BACKUP_DIR/binlog/<nama>.gz.enc. RPO ≈ interval jadwal --binlog. Hak user backup tambahan:
 * RELOAD, REPLICATION CLIENT, REPLICATION SLAVE (lihat docs/HA-DR.md).
 */
import '../src/config/load-env.js';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { PassThrough, Transform } from 'node:stream';

const MAGIC = Buffer.from('SIMRSBK1');
const { DB_HOST = '127.0.0.1', DB_PORT = '3306', DB_USER = 'root', DB_PASSWORD = '', DB_NAME = 'simrs_v2', BACKUP_KEY, UPLOAD_DIR = 'uploads' } = process.env;
const BACKUP_DIR = path.resolve(process.env.BACKUP_DIR || 'backups');
const MYSQLDUMP = process.env.MYSQLDUMP_PATH || 'mysqldump';

if (!BACKUP_KEY || BACKUP_KEY.length < 32) {
  console.error('❌ BACKUP_KEY belum diisi (minimal 32 karakter) di .env');
  process.exit(1);
}

/** Stream enkripsi: tulis header, lalu ciphertext, lalu tag di akhir. */
function encryptStream() {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(BACKUP_KEY, salt, 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  let headerSent = false;
  return new Transform({
    transform(chunk, _enc, cb) {
      if (!headerSent) {
        this.push(Buffer.concat([MAGIC, salt, iv]));
        headerSent = true;
      }
      cb(null, cipher.update(chunk));
    },
    flush(cb) {
      if (!headerSent) this.push(Buffer.concat([MAGIC, salt, iv]));
      this.push(cipher.final());
      this.push(cipher.getAuthTag());
      cb();
    },
  });
}

const stamp = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

/** Apakah binary log server aktif (gagal dibaca → dianggap tidak). */
async function binlogAktif() {
  const mysql = (await import('mysql2/promise')).default;
  const conn = await mysql.createConnection({ host: DB_HOST, port: Number(DB_PORT), user: DB_USER, password: DB_PASSWORD });
  try {
    const [[v]] = await conn.query('SELECT @@log_bin AS log_bin');
    return Number(v.log_bin) === 1;
  } finally {
    await conn.end();
  }
}

/** Ambil koordinat binlog dari komentar kepala dump (--source-data=2 / --master-data=2). */
export function koordinatDump(teks) {
  const m = /(?:SOURCE|MASTER)_LOG_FILE='([^']+)',\s*(?:SOURCE|MASTER)_LOG_POS=(\d+)/.exec(teks);
  return m ? { file: m[1], pos: Number(m[2]) } : null;
}

async function backupDatabase(file, { binlog = false } = {}) {
  const args = ['-h', DB_HOST, '-P', String(DB_PORT), '-u', DB_USER, '--single-transaction', '--quick', '--routines', '--triggers', '--events', '--hex-blob', '--default-character-set=utf8mb4', '--set-gtid-purged=OFF', ...(binlog ? ['--source-data=2'] : []), '--databases', DB_NAME];
  const child = spawn(MYSQLDUMP, args, { env: { ...process.env, MYSQL_PWD: DB_PASSWORD }, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d.toString()));
  const exit = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`mysqldump gagal (kode ${code}): ${stderr.replace(/password[^\n]*/gi, '').slice(0, 400)}`))));
  });
  // Intip ±64 KB pertama dump untuk koordinat binlog (isi data tidak disimpan di memori).
  let kepala = '';
  const intip = new Transform({
    transform(chunk, _e, cb) {
      if (kepala.length < 65_536) kepala += chunk.toString('utf8', 0, Math.min(chunk.length, 65_536));
      cb(null, chunk);
    },
  });
  await Promise.all([pipeline(child.stdout, intip, zlib.createGzip({ level: 6 }), encryptStream(), fs.createWriteStream(file, { flags: 'wx' })), exit]);
  return binlog ? koordinatDump(kepala) : null;
}

/** Arsip sederhana folder uploads: [panjang path 4B][path][ukuran 8B][isi] berulang. */
async function backupUploads(file) {
  const root = path.resolve(UPLOAD_DIR);
  const src = new PassThrough();
  const done = pipeline(src, zlib.createGzip({ level: 6 }), encryptStream(), fs.createWriteStream(file, { flags: 'wx' }));
  let count = 0;
  async function walk(dir) {
    let entries = [];
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) await walk(full);
      else if (e.isFile()) {
        const rel = Buffer.from(path.relative(root, full).split(path.sep).join('/'));
        const data = await fsp.readFile(full);
        const head = Buffer.alloc(12);
        head.writeUInt32BE(rel.length, 0);
        head.writeBigUInt64BE(BigInt(data.length), 4);
        if (!src.write(Buffer.concat([head.subarray(0, 4), rel, head.subarray(4)]))) await new Promise((r) => src.once('drain', r));
        if (!src.write(data)) await new Promise((r) => src.once('drain', r));
        count += 1;
      }
    }
  }
  await walk(root);
  src.end();
  await done;
  return count;
}

/** Rotasi: simpan harian 14 terakhir, mingguan (Minggu) 8, bulanan (tanggal 1) 12. */
async function rotasi() {
  const files = (await fsp.readdir(BACKUP_DIR)).filter((f) => /^db-\d{8}-\d{6}\.sql\.gz\.enc$/.test(f)).sort().reverse();
  const keep = new Set();
  const byDay = new Map();
  for (const f of files) {
    const day = f.slice(3, 11);
    if (!byDay.has(day)) byDay.set(day, f); // satu per hari (yang terbaru)
  }
  const days = [...byDay.keys()];
  days.slice(0, 14).forEach((d) => keep.add(byDay.get(d)));
  days.filter((d) => new Date(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T12:00:00`).getDay() === 0).slice(0, 8).forEach((d) => keep.add(byDay.get(d)));
  days.filter((d) => d.endsWith('01')).slice(0, 12).forEach((d) => keep.add(byDay.get(d)));
  let dihapus = 0;
  for (const f of files) {
    if (keep.has(f)) continue;
    await fsp.rm(path.join(BACKUP_DIR, f), { force: true });
    await fsp.rm(path.join(BACKUP_DIR, f.replace(/^db-/, 'uploads-').replace('.sql.gz.enc', '.bin.gz.enc')), { force: true });
    dihapus += 1;
  }
  return dihapus;
}

async function tulisStatus(entry) {
  const p = path.join(BACKUP_DIR, 'status.json');
  let st = { riwayat: [] };
  try {
    st = JSON.parse(await fsp.readFile(p, 'utf8'));
  } catch {
    /* status baru */
  }
  st.riwayat = [entry, ...(st.riwayat ?? [])].slice(0, 30);
  if (entry.ok) Object.assign(st, { terakhir: entry.waktu, file: entry.file, ukuran: entry.ukuran, durasi_ms: entry.durasi_ms });
  await fsp.writeFile(p, JSON.stringify(st, null, 2));
}

// =============================================================================
// BACKUP INKREMENTAL BINLOG (--binlog)
// =============================================================================
const BINLOG_DIR = path.join(BACKUP_DIR, 'binlog');
const MYSQLBINLOG = process.env.MYSQLBINLOG_PATH || 'mysqlbinlog';
const NAMA_BINLOG = /^[A-Za-z0-9_.-]+\.\d{6,}$/;

/** Urutan nomor binlog (binlog.000012 → 12). */
export const nomorBinlog = (nama) => Number(String(nama).split('.').pop());

async function salinBinlog(nama) {
  if (!NAMA_BINLOG.test(nama)) throw new Error(`Nama binlog tidak wajar: ${nama}`);
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'simrs-binlog-'));
  try {
    const args = ['--read-from-remote-server', '--raw', '-h', DB_HOST, '-P', String(DB_PORT), '-u', DB_USER, `--result-file=${tmpDir}${path.sep}`, nama];
    const child = spawn(MYSQLBINLOG, args, { env: { ...process.env, MYSQL_PWD: DB_PASSWORD }, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (d) => (stderr += d.toString()));
    await new Promise((resolve, reject) => {
      child.on('error', reject);
      child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`mysqlbinlog gagal (kode ${code}): ${stderr.replace(/password[^\n]*/gi, '').slice(0, 300)}`))));
    });
    const mentah = path.join(tmpDir, nama);
    const isi = await fsp.readFile(mentah);
    const sha256 = crypto.createHash('sha256').update(isi).digest('hex');
    const tujuan = path.join(BINLOG_DIR, `${nama}.gz.enc`);
    const sementara = `${tujuan}.tmp-${process.pid}`;
    await pipeline(fs.createReadStream(mentah), zlib.createGzip({ level: 6 }), encryptStream(), fs.createWriteStream(sementara, { flags: 'wx', mode: 0o600 }));
    await fsp.rename(sementara, tujuan); // atomik: berkas .enc yang terlihat selalu utuh
    return { ukuran: isi.length, sha256 };
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
}

async function backupBinlog() {
  const t0 = Date.now();
  await fsp.mkdir(BINLOG_DIR, { recursive: true });
  const pStatus = path.join(BINLOG_DIR, 'status.json');
  let st = { berkas: {} };
  try {
    st = JSON.parse(await fsp.readFile(pStatus, 'utf8'));
    st.berkas ??= {};
  } catch {
    /* status baru */
  }
  const mysql = (await import('mysql2/promise')).default;
  const conn = await mysql.createConnection({ host: DB_HOST, port: Number(DB_PORT), user: DB_USER, password: DB_PASSWORD });
  const hasil = { disalin: [], celah: null };
  try {
    const [[v]] = await conn.query('SELECT @@log_bin AS log_bin');
    if (Number(v.log_bin) !== 1) throw new Error('Binary log MySQL nonaktif (log_bin=OFF) — aktifkan dulu, lihat docs/HA-DR.md');
    // Tutup berkas aktif agar seluruh transaksi s.d. saat ini berada di berkas yang sudah final.
    await conn.query('FLUSH BINARY LOGS');
    const [rows] = await conn.query('SHOW BINARY LOGS');
    const tertutup = rows.slice(0, -1).map((r) => r.Log_name); // yang terakhir = sedang ditulis
    const sudah = Object.keys(st.berkas).sort((a, b) => nomorBinlog(a) - nomorBinlog(b));
    const terakhir = sudah.length ? nomorBinlog(sudah[sudah.length - 1]) : null;
    // Celah rantai: berkas setelah salinan terakhir sudah di-PURGE server sebelum sempat disalin.
    if (terakhir != null && tertutup.length && nomorBinlog(tertutup[0]) > terakhir + 1) {
      hasil.celah = `binlog nomor ${terakhir + 1}–${nomorBinlog(tertutup[0]) - 1} sudah dihapus server sebelum disalin — PITR hanya bisa dimulai dari backup penuh setelahnya`;
    }
    for (const nama of tertutup) {
      if (st.berkas[nama]) continue;
      if (terakhir != null && nomorBinlog(nama) < terakhir) continue; // lebih tua dari rantai tersimpan
      const r = await salinBinlog(nama);
      st.berkas[nama] = { ...r, disalin_at: new Date().toISOString() };
      hasil.disalin.push(nama);
    }
  } finally {
    await conn.end();
  }
  // Rotasi salinan binlog lama.
  const hari = Math.max(1, Number(process.env.BACKUP_BINLOG_HARI) || 35);
  let dihapus = 0;
  for (const [nama, info] of Object.entries(st.berkas)) {
    if (Date.parse(info.disalin_at) < Date.now() - hari * 86_400_000) {
      await fsp.rm(path.join(BINLOG_DIR, `${nama}.gz.enc`), { force: true });
      delete st.berkas[nama];
      dihapus += 1;
    }
  }
  Object.assign(st, { terakhir: new Date().toISOString(), ok: true, celah: hasil.celah ?? st.celah ?? null, durasi_ms: Date.now() - t0 });
  await fsp.writeFile(pStatus, JSON.stringify(st, null, 2));
  await tulisStatusBinlog({ terakhir: st.terakhir, ok: true, disalin: hasil.disalin.length, jumlah: Object.keys(st.berkas).length, celah: st.celah });
  return { ...hasil, dihapus };
}

/** Ringkasan binlog di status.json utama (tampil di Keamanan → Backup). */
async function tulisStatusBinlog(ringkas) {
  const p = path.join(BACKUP_DIR, 'status.json');
  let st = { riwayat: [] };
  try {
    st = JSON.parse(await fsp.readFile(p, 'utf8'));
  } catch {
    /* status baru */
  }
  st.binlog = ringkas;
  await fsp.writeFile(p, JSON.stringify(st, null, 2));
}

async function mainBinlog() {
  try {
    const r = await backupBinlog();
    console.log(`✅ Binlog: ${r.disalin.length} berkas baru disalin${r.disalin.length ? ` (${r.disalin.join(', ')})` : ''}, ${r.dihapus} salinan lama dihapus.`);
    if (r.celah) console.warn(`⚠️  ${r.celah}`);
  } catch (err) {
    await tulisStatusBinlog({ terakhir: new Date().toISOString(), ok: false, galat: err.message.slice(0, 300) }).catch(() => {});
    console.error('❌ Backup binlog gagal:', err.message);
    process.exit(1);
  }
}

async function main() {
  await fsp.mkdir(BACKUP_DIR, { recursive: true });
  if (process.argv.includes('--binlog')) return mainBinlog();
  const t0 = Date.now();
  // --simpan: backup pengaman sebelum operasi berisiko (migrasi/upgrade/impor massal). Akhiran "-simpan"
  // membuat berkas TIDAK cocok dengan pola rotasi() → tidak pernah terhapus otomatis (hapus manual bila
  // sudah tidak diperlukan). Tanpa opsi ini, backup kedua di hari yang sama menggantikan yang pertama.
  const s = stamp() + (process.argv.includes('--simpan') ? '-simpan' : '');
  const dbFile = path.join(BACKUP_DIR, `db-${s}.sql.gz.enc`);
  const upFile = path.join(BACKUP_DIR, `uploads-${s}.bin.gz.enc`);
  try {
    console.log(`▶ Backup database ${DB_NAME} …`);
    // PITR opt-in (BACKUP_BINLOG=true): --source-data butuh hak RELOAD — tanpa opt-in perilaku lama.
    let pitr = String(process.env.BACKUP_BINLOG ?? '').toLowerCase() === 'true';
    if (pitr && !(await binlogAktif().catch(() => false))) {
      console.warn('⚠️  BACKUP_BINLOG=true tetapi binary log server nonaktif — koordinat PITR tidak disertakan');
      pitr = false;
    }
    const koordinat = await backupDatabase(dbFile, { binlog: pitr });
    console.log('▶ Backup folder uploads …');
    const n = await backupUploads(upFile);
    const ukuran = (await fsp.stat(dbFile)).size + (await fsp.stat(upFile)).size;
    const dihapus = await rotasi();
    const entry = { waktu: new Date().toISOString(), file: path.basename(dbFile), ukuran, durasi_ms: Date.now() - t0, ok: true, jumlah_file_upload: n, ...(koordinat ? { binlog_file: koordinat.file, binlog_pos: koordinat.pos } : {}) };
    await tulisStatus(entry);
    console.log(`✅ Selesai: ${path.basename(dbFile)} + ${n} file upload (${(ukuran / 1048576).toFixed(1)} MB), ${dihapus} backup lama dihapus.`);
  } catch (err) {
    await fsp.rm(dbFile, { force: true });
    await fsp.rm(upFile, { force: true });
    await tulisStatus({ waktu: new Date().toISOString(), file: null, ukuran: 0, durasi_ms: Date.now() - t0, ok: false, error: err.message.slice(0, 300) });
    console.error('❌ Backup gagal:', err.message);
    process.exit(1);
  }
}

main();
