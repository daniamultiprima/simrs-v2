/**
 * Runner migrasi SQL (database/migrations/*.sql) — dipakai bersama oleh:
 *   - scripts/migrate.js  (npm run db:migrate)
 *   - server.js           (otomatis saat server start, lihat AUTO_MIGRATE)
 *
 * Riwayat dicatat di tabel `_migrasi` sehingga file yang sama tidak dijalankan
 * dua kali. Dua proses yang start bersamaan dicegah dengan GET_LOCK MySQL.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS_DIR = path.resolve(__dirname, '../../database/migrations');

/** Koneksi khusus migrasi — multipleStatements diizinkan karena SQL berasal dari developer. */
export async function koneksiMigrasi() {
  const { DB_HOST = '127.0.0.1', DB_PORT = '3306', DB_USER = 'root', DB_PASSWORD = '' } = process.env;
  return mysql.createConnection({ host: DB_HOST, port: Number(DB_PORT), user: DB_USER, password: DB_PASSWORD, multipleStatements: true, charset: 'utf8mb4' });
}

export function namaDb() {
  const n = process.env.DB_NAME || 'simrs_v2';
  if (!/^[A-Za-z0-9_]+$/.test(n)) throw new Error('DB_NAME hanya boleh huruf, angka, dan garis bawah');
  return n;
}

/**
 * Jalankan migrasi yang belum pernah dijalankan.
 * @param {{ conn?: import('mysql2/promise').Connection, log?: (msg: string) => void }} [opt]
 * @returns {Promise<string[]>} nama file yang dijalankan
 */
export async function jalankanMigrasi({ conn: luar, log = () => {} } = {}) {
  const conn = luar ?? (await koneksiMigrasi());
  const db = namaDb();
  try {
    await conn.query(`CREATE DATABASE IF NOT EXISTS \`${db}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await conn.query(`USE \`${db}\``);
    const [[{ dapat }]] = await conn.query("SELECT GET_LOCK('simrs_migrasi', 120) AS dapat");
    if (!dapat) throw new Error('Migrasi sedang dijalankan proses lain');
    try {
      await conn.query(`CREATE TABLE IF NOT EXISTS _migrasi (
        nama VARCHAR(150) PRIMARY KEY,
        dijalankan_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`);
      const done = new Set((await conn.query('SELECT nama FROM _migrasi'))[0].map((r) => r.nama));
      const files = (await fs.readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
      const dijalankan = [];
      for (const file of files) {
        if (done.has(file)) continue;
        const sql = await fs.readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
        log(`▶ ${file} ... `);
        await conn.query(sql);
        await conn.query('INSERT INTO _migrasi (nama) VALUES (?)', [file]);
        log('OK\n');
        dijalankan.push(file);
      }
      return dijalankan;
    } finally {
      await conn.query("SELECT RELEASE_LOCK('simrs_migrasi')").catch(() => {});
    }
  } finally {
    if (!luar) await conn.end();
  }
}
