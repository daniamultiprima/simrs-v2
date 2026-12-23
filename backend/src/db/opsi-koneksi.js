/**
 * OPSI KONEKSI MYSQL — dipakai bersama oleh pool aplikasi (db/pool.js), pool kunci pekerja
 * (core/pekerja.js), runner migrasi (db/migrate.js), dan alat backup (scripts/backup.js).
 *
 * Latar belakang: MySQL 8 memakai plugin `caching_sha2_password` secara bawaan. Setelah MySQL
 * di-restart, login pertama tiap akun memerlukan "full authentication": password dikirim lewat
 * kanal aman (TLS atau socket Unix), atau dienkripsi dengan kunci RSA server. mysql2 ≥ 3.25
 * MENOLAK mengambil kunci RSA lewat TCP tanpa TLS (rentan disusupi di jalur jaringan), sehingga
 * aplikasi gagal terhubung setelah MySQL restart bila tidak memakai kanal aman.
 *
 * Konfigurasi produksi (pilih salah satu):
 *   DB_SOCKET=/var/run/mysqld/mysqld.sock   MySQL di mesin yang sama (disarankan; host/port diabaikan)
 *   DB_SSL=true + DB_SSL_CA=/path/ca.pem     MySQL di mesin lain; identitas server diverifikasi
 *   DB_SSL=true (tanpa DB_SSL_CA)            TLS tanpa verifikasi sertifikat — hanya untuk jaringan tepercaya
 * Tanpa keduanya: TCP biasa (cukup untuk pengembangan, mis. root tanpa password).
 */
import fs from 'node:fs';

const BENAR = new Set(['1', 'true', 'ya', 'yes', 'on']);

/** Nilai teks konfigurasi → boolean ('true', '1', 'ya', 'on' = benar). */
export function bendera(v) {
  return BENAR.has(String(v ?? '').trim().toLowerCase());
}

/**
 * @param {Record<string, any>} [e] sumber konfigurasi (objek `env` tervalidasi atau `process.env`)
 * @returns {{ user: string, password: string, host?: string, port?: number, socketPath?: string,
 *   ssl?: { ca?: string, rejectUnauthorized: boolean, checkServerIdentity?: () => undefined } }}
 */
export function opsiKoneksiDb(e = process.env) {
  /** @type {ReturnType<typeof opsiKoneksiDb>} */
  const o = { user: e.DB_USER || 'root', password: e.DB_PASSWORD ?? '' };
  const soket = String(e.DB_SOCKET ?? '').trim();
  if (soket) o.socketPath = soket;
  else {
    o.host = e.DB_HOST || '127.0.0.1';
    o.port = Number(e.DB_PORT || 3306);
  }
  if (bendera(e.DB_SSL)) {
    const ca = String(e.DB_SSL_CA ?? '').trim();
    // Dengan CA: rantai sertifikat diverifikasi (setara --ssl-mode=VERIFY_CA). Nama host tidak dicocokkan
    // karena sertifikat bawaan MySQL (auto_generate_certs) tidak memuat nama host server.
    o.ssl = ca
      ? { ca: fs.readFileSync(ca, 'utf8'), rejectUnauthorized: true, checkServerIdentity: () => undefined }
      : { rejectUnauthorized: false };
  }
  return o;
}

/**
 * Argumen koneksi untuk klien baris-perintah MySQL (mysqldump, mysqlbinlog) yang setara dengan
 * opsiKoneksiDb. Password TIDAK termasuk (kirim lewat MYSQL_PWD agar tidak tampak di daftar proses).
 * @param {Record<string, any>} [e]
 * @returns {string[]}
 */
export function argumenKlienMysql(e = process.env) {
  const o = opsiKoneksiDb({ ...e, DB_SSL_CA: '' }); // CA dibaca klien sendiri lewat --ssl-ca
  const a = o.socketPath ? ['--socket', o.socketPath] : ['-h', o.host, '-P', String(o.port)];
  a.push('-u', o.user);
  if (bendera(e.DB_SSL)) {
    const ca = String(e.DB_SSL_CA ?? '').trim();
    a.push(ca ? '--ssl-mode=VERIFY_CA' : '--ssl-mode=REQUIRED');
    if (ca) a.push(`--ssl-ca=${ca}`);
  }
  return a;
}
