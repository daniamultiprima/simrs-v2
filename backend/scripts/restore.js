/**
 * PULIHKAN BACKUP TERENKRIPSI.
 *
 *   npm run restore -- --file=backups/db-20261104-020000.sql.gz.enc --target=simrs_restore
 *   npm run restore -- --file=backups/uploads-20261104-020000.bin.gz.enc --uploads-to=uploads_restore
 *
 *   PITR (point-in-time recovery, N2-32) — backup penuh ber-koordinat binlog (BACKUP_BINLOG=true)
 *   + salinan binlog (npm run backup -- --binlog), diputar ulang s.d. waktu tertentu:
 *   npm run restore -- --pitr --file=backups/db-20261117-020000.sql.gz.enc --target=simrs_pitr \
 *                      --sampai="2026-11-17 10:14:59" [--binlog-dir=backups/binlog]
 *   (--sampai = jam RS menurut DB_TIMEZONE, sama dengan jam di aplikasi; tanpa --sampai = semua binlog
 *    yang tersedia diputar). Event setelah --sampai TIDAK diterapkan — mis. tepat sebelum
 *    DROP/DELETE yang keliru atau sebelum serangan ransomware.
 *
 * Keamanan:
 *  - File didekripsi & diverifikasi (tag AES-GCM) SEPENUHNYA ke file sementara
 *    sebelum menyentuh database — file rusak/dimanipulasi ditolak tanpa efek apa pun.
 *  - Menolak memulihkan ke database produksi (DB_NAME) kecuali dengan --force.
 *    Praktik baik: pulihkan ke database uji, periksa, baru alihkan aplikasi.
 *
 * Variabel .env: BACKUP_KEY, DB_HOST/PORT/USER/PASSWORD, MYSQL_PATH (default "mysql"),
 *                MYSQLBINLOG_PATH (default "mysqlbinlog", hanya untuk --pitr).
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
import { StringDecoder } from 'node:string_decoder';

const MAGIC = Buffer.from('SIMRSBK1');
const { DB_HOST = '127.0.0.1', DB_PORT = '3306', DB_USER = 'root', DB_PASSWORD = '', DB_NAME = 'simrs_v2', BACKUP_KEY } = process.env;
const MYSQL = process.env.MYSQL_PATH || 'mysql';
const MYSQLBINLOG = process.env.MYSQLBINLOG_PATH || 'mysqlbinlog';
const BACKUP_DIR = path.resolve(process.env.BACKUP_DIR || 'backups');
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=').slice(1).join('=');
const flag = (name) => process.argv.includes(`--${name}`);

function fail(msg) {
  console.error(`❌ ${msg}`);
  process.exit(1);
}

/** Dekripsi + verifikasi ke file sementara (gzip). */
async function decryptToTemp(file) {
  const buf = await fsp.readFile(file);
  if (buf.length < MAGIC.length + 28 + 16 || !buf.subarray(0, 8).equals(MAGIC)) fail('Bukan file backup SIMRS yang valid');
  const salt = buf.subarray(8, 24);
  const iv = buf.subarray(24, 36);
  const tag = buf.subarray(buf.length - 16);
  const data = buf.subarray(36, buf.length - 16);
  const key = crypto.scryptSync(BACKUP_KEY, salt, 32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  let plain;
  try {
    plain = Buffer.concat([decipher.update(data), decipher.final()]);
  } catch {
    fail('Verifikasi gagal: BACKUP_KEY salah atau file backup rusak/dimanipulasi');
  }
  const tmp = path.join(os.tmpdir(), `simrs-restore-${crypto.randomBytes(6).toString('hex')}.gz`);
  await fsp.writeFile(tmp, plain, { mode: 0o600 });
  return tmp;
}

async function restoreDb(file, target) {
  if (!/^[A-Za-z0-9_]+$/.test(target)) fail('Nama database target hanya huruf, angka, garis bawah');
  if (target === DB_NAME && !flag('force')) fail(`Menolak menimpa database produksi "${DB_NAME}". Pulihkan ke database lain dulu, atau tambahkan --force bila benar-benar yakin.`);
  const tmp = await decryptToTemp(file);
  try {
    const env = { ...process.env, MYSQL_PWD: DB_PASSWORD };
    const base = ['-h', DB_HOST, '-P', String(DB_PORT), '-u', DB_USER, '--default-character-set=utf8mb4'];
    await run(spawn(MYSQL, [...base, '-e', `CREATE DATABASE IF NOT EXISTS \`${target}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`], { env }));
    const child = spawn(MYSQL, [...base, target], { env, stdio: ['pipe', 'inherit', 'pipe'] });
    // Dump memuat "CREATE DATABASE/USE <db asli>" — ubah ke target agar tidak menimpa DB asli.
    const { Transform } = await import('node:stream');
    // StringDecoder: karakter UTF-8 multi-byte (é, —, •, huruf non-latin) yang terpotong
    // di batas chunk TIDAK boleh diubah menjadi "�" (isi data rusak saat restore).
    const decoder = new StringDecoder('utf8');
    const ganti = (s) =>
      s
        .replace(new RegExp(`CREATE DATABASE /\\*!32312 IF NOT EXISTS\\*/ \`${DB_NAME}\``, 'g'), `CREATE DATABASE IF NOT EXISTS \`${target}\``)
        .replace(new RegExp(`USE \`${DB_NAME}\``, 'g'), `USE \`${target}\``);
    let kepala = '';
    const rename = new Transform({
      transform(chunk, _e, cb) {
        const s = decoder.write(chunk);
        if (kepala.length < 65_536) kepala += s.slice(0, 65_536);
        cb(null, /USE `|CREATE DATABASE/.test(s) ? ganti(s) : s);
      },
      flush(cb) {
        cb(null, ganti(decoder.end()));
      },
    });
    // Tunggu keduanya; bila mysql gagal, tampilkan pesan mysql (bukan sekadar EPIPE).
    const [pipe, proc] = await Promise.allSettled([pipeline(fs.createReadStream(tmp), zlib.createGunzip(), rename, child.stdin), run(child)]);
    if (proc.status === 'rejected') throw new Error(`mysql: ${proc.reason.message}`);
    if (pipe.status === 'rejected') throw pipe.reason;
    console.log(`✅ Database dipulihkan ke "${target}". Periksa datanya sebelum dipakai aplikasi.`);
    return { koordinat: koordinatDump(kepala), sumber: /^-- Current Database: `([^`]+)`/m.exec(kepala)?.[1] ?? DB_NAME };
  } finally {
    await fsp.rm(tmp, { force: true });
  }
}

async function restoreUploads(file, dest) {
  const tmp = await decryptToTemp(file);
  try {
    const buf = zlib.gunzipSync(await fsp.readFile(tmp));
    const root = path.resolve(dest);
    let off = 0;
    let n = 0;
    while (off < buf.length) {
      const len = buf.readUInt32BE(off);
      off += 4;
      const rel = buf.subarray(off, off + len).toString('utf8');
      off += len;
      const size = Number(buf.readBigUInt64BE(off));
      off += 8;
      const out = path.resolve(root, rel);
      if (!out.startsWith(root + path.sep)) fail(`Path tidak aman di arsip: ${rel}`); // cegah path traversal
      await fsp.mkdir(path.dirname(out), { recursive: true });
      await fsp.writeFile(out, buf.subarray(off, off + size));
      off += size;
      n += 1;
    }
    console.log(`✅ ${n} file dipulihkan ke ${root}`);
  } finally {
    await fsp.rm(tmp, { force: true });
  }
}

/** Koordinat binlog dari komentar kepala dump (--source-data=2 / --master-data=2). */
function koordinatDump(teks) {
  const m = /(?:SOURCE|MASTER)_LOG_FILE='([^']+)',\s*(?:SOURCE|MASTER)_LOG_POS=(\d+)/.exec(teks);
  return m ? { file: m[1], pos: Number(m[2]) } : null;
}

const nomorBinlog = (nama) => Number(String(nama).split('.').pop());

/** Offset DB_TIMEZONE '+07:00' → TZ 'LOK-07:00' (POSIX: tanda dibalik; nama zona 3 huruf wajib di MSVCRT). */
function zonaPosix(offset) {
  const m = /^([+-])(\d{2}):(\d{2})$/.exec(String(offset || '+07:00'));
  return m ? `LOK${m[1] === '+' ? '-' : '+'}${m[2]}:${m[3]}` : 'LOK-07:00';
}

/** Pulihkan backup penuh lalu putar ulang binlog s.d. --sampai (PITR). */
async function restorePitr(file, target) {
  const sampai = arg('sampai');
  if (sampai != null && !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(sampai)) fail('--sampai harus berformat "YYYY-MM-DD HH:MM:SS"');
  const dir = path.resolve(arg('binlog-dir') || path.join(BACKUP_DIR, 'binlog'));
  // Periksa ketersediaan rantai binlog SEBELUM menyentuh database target.
  let daftar;
  try {
    daftar = (await fsp.readdir(dir)).filter((n) => /\.\d{6,}\.gz\.enc$/.test(n));
  } catch {
    fail(`Folder salinan binlog tidak ditemukan: ${dir}`);
  }
  // Baca kepala dump dulu (koordinat binlog) agar rantai binlog diperiksa SEBELUM target disentuh.
  const tmpKepala = await decryptToTemp(file);
  let kepala = '';
  const rs = fs.createReadStream(tmpKepala);
  const gz = rs.pipe(zlib.createGunzip());
  try {
    for await (const potong of gz) {
      kepala += potong.toString('utf8');
      if (kepala.length >= 65_536) break;
    }
  } finally {
    gz.destroy();
    rs.destroy();
    if (!rs.closed) await new Promise((r) => rs.once('close', r));
    await fsp.rm(tmpKepala, { force: true });
  }
  const koordinat = koordinatDump(kepala);
  if (!koordinat) fail('Backup penuh ini tidak memuat koordinat binlog — buat backup penuh dengan BACKUP_BINLOG=true (lihat docs/HA-DR.md).');
  const dasar = koordinat.file.replace(/\.\d+$/, '');
  const mulai = nomorBinlog(koordinat.file);
  const berkas = daftar
    .map((n) => n.replace(/\.gz\.enc$/, ''))
    .filter((n) => n.replace(/\.\d+$/, '') === dasar && nomorBinlog(n) >= mulai)
    .sort((a, b) => nomorBinlog(a) - nomorBinlog(b));
  if (!berkas.length || nomorBinlog(berkas[0]) !== mulai) fail(`Salinan binlog awal ${koordinat.file} tidak ada di ${dir} — jalankan "npm run backup -- --binlog" di server sumber dulu.`);
  for (let i = 1; i < berkas.length; i++) {
    if (nomorBinlog(berkas[i]) !== nomorBinlog(berkas[i - 1]) + 1) fail(`Rantai binlog terputus setelah ${berkas[i - 1]} — PITR tidak dapat melewati celah.`);
  }
  const { sumber } = await restoreDb(file, target);
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'simrs-pitr-'));
  try {
    const mentah = [];
    for (const b of berkas) {
      const gz = await decryptToTemp(path.join(dir, `${b}.gz.enc`));
      const out = path.join(tmpDir, b);
      await pipeline(fs.createReadStream(gz), zlib.createGunzip(), fs.createWriteStream(out, { mode: 0o600 }));
      await fsp.rm(gz, { force: true });
      mentah.push(out);
    }
    // --skip-gtids: GTID transaksi asli sudah tercatat di server sumber — tanpa ini event dilewati
    // bila dipulihkan ke server yang sama. --rewrite-db diterapkan sebelum --database (dok. MySQL).
    const argsBinlog = [
      `--start-position=${koordinat.pos}`,
      ...(sampai ? [`--stop-datetime=${sampai}`] : []),
      '--skip-gtids',
      `--rewrite-db=${sumber}->${target}`,
      `--database=${target}`,
      ...mentah,
    ];
    const env = { ...process.env, MYSQL_PWD: DB_PASSWORD };
    // mysqlbinlog menafsirkan --stop-datetime dalam zona waktu PROSESNYA. TZ=Asia/Jakarta (dari .env)
    // tidak dikenali runtime C Windows (jatuh ke UTC → batas meleset 7 jam, event SETELAH --sampai
    // ikut diputar!) → pakai bentuk POSIX dari DB_TIMEZONE yang dipahami glibc & MSVCRT.
    const pembaca = spawn(MYSQLBINLOG, argsBinlog, { env: { ...process.env, TZ: zonaPosix(process.env.DB_TIMEZONE) }, stdio: ['ignore', 'pipe', 'pipe'] });
    const penulis = spawn(MYSQL, ['-h', DB_HOST, '-P', String(DB_PORT), '-u', DB_USER, '--binary-mode', '--default-character-set=utf8mb4', target], { env, stdio: ['pipe', 'inherit', 'pipe'] });
    const [pipa, p1, p2] = await Promise.allSettled([pipeline(pembaca.stdout, penulis.stdin), run(pembaca), run(penulis)]);
    if (p1.status === 'rejected') throw new Error(`mysqlbinlog: ${p1.reason.message}`);
    if (p2.status === 'rejected') throw new Error(`mysql: ${p2.reason.message}`);
    if (pipa.status === 'rejected') throw pipa.reason;
    console.log(`✅ PITR: ${berkas.length} berkas binlog (${berkas[0]} … ${berkas[berkas.length - 1]}) diputar ulang ke "${target}" mulai posisi ${koordinat.pos}${sampai ? ` s.d. ${sampai}` : ' (semua)'}.`);
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
}

function run(child) {
  return new Promise((resolve, reject) => {
    let err = '';
    child.stderr?.on('data', (d) => (err += d.toString()));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.slice(0, 500) || `exit ${code}`))));
  });
}

async function main() {
  if (!BACKUP_KEY) fail('BACKUP_KEY belum diisi di .env');
  const file = arg('file');
  if (!file) fail('Gunakan --file=<path backup>');
  if (/uploads-.*\.bin\.gz\.enc$/.test(file)) {
    await restoreUploads(file, arg('uploads-to') || 'uploads_restore');
  } else {
    const target = arg('target');
    if (!target) fail('Gunakan --target=<nama database tujuan>');
    if (flag('pitr')) await restorePitr(file, target);
    else await restoreDb(file, target);
  }
}

main().catch((e) => fail(e.message));
