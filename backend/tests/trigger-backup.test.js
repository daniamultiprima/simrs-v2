/**
 * Uji KETERPULIHAN BACKUP — trigger database harus dapat di-dump & dipulihkan.
 *
 * Trigger satu-pernyataan yang dibuat di tengah berkas migrasi multi-statement dapat menyimpan titik koma
 * penutup di badannya ("... 'append-only';"). mysqldump lalu menulis titik koma itu tepat sebelum penutup
 * komentar versi MySQL → restore gagal (ERROR 1064), artinya backup tidak bisa dipulihkan (diperbaiki
 * migrasi 791–793).
 *
 *  1. Tidak ada trigger yang badannya diakhiri titik koma (information_schema.TRIGGERS).
 *  2. (Bila MYSQLDUMP_PATH & MYSQL_PATH tersedia) dump skema + trigger DB uji → pulihkan ke DB sementara → semua
 *     trigger ikut terpulihkan.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/trigger-backup.test.js
 * Dilewati bila DB tidak terjangkau atau DB_PORT=3306 (database kerja).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';

process.env.NODE_ENV = 'test';
const { pool, query, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) tidak tersedia' };

test('tidak ada trigger yang badannya diakhiri titik koma (dump dapat dipulihkan)', opts, async () => {
  const rows = await query(
    'SELECT TRIGGER_NAME AS nama, ACTION_STATEMENT AS badan FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()',
  );
  assert.ok(rows.length > 0, 'ada trigger di database');
  const rusak = rows.filter((r) => /;\s*$/.test(String(r.badan))).map((r) => r.nama);
  assert.deepEqual(rusak, [], `trigger dengan titik koma di akhir badan (restore akan gagal): ${rusak.join(', ')}`);
});

/** Jalankan proses; kembalikan { code, stdout, stderr }. */
function jalan(bin, args, input) {
  return new Promise((resolve) => {
    const p = spawn(bin, args, { env: { ...process.env, MYSQL_PWD: env.DB_PASSWORD } });
    let stdout = '';
    let stderr = '';
    p.stdout.on('data', (d) => (stdout += d));
    p.stderr.on('data', (d) => (stderr += d));
    p.on('error', (e) => resolve({ code: -1, stdout, stderr: String(e) }));
    p.on('close', (code) => resolve({ code, stdout, stderr }));
    if (input !== undefined) p.stdin.end(input);
  });
}

const MYSQLDUMP = process.env.MYSQLDUMP_PATH;
const MYSQL = process.env.MYSQL_PATH;
const bisaDump = dbOk && MYSQLDUMP && MYSQL && fs.existsSync(MYSQLDUMP) && fs.existsSync(MYSQL);
const target = `uji_restore_trg_${Date.now().toString(36)}`;

test(
  'dump skema + trigger → restore ke DB sementara → semua trigger terpulihkan',
  { skip: bisaDump ? false : 'set MYSQLDUMP_PATH & MYSQL_PATH (klien MySQL) untuk uji restore' },
  async () => {
    const base = ['-h', env.DB_HOST, '-P', String(env.DB_PORT), '-u', env.DB_USER, '--default-character-set=utf8mb4'];
    const dump = await jalan(MYSQLDUMP, [...base, '--no-data', '--triggers', '--routines', '--set-gtid-purged=OFF', env.DB_NAME]);
    assert.equal(dump.code, 0, dump.stderr);
    assert.equal((await jalan(MYSQL, [...base, '-e', `CREATE DATABASE \`${target}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`])).code, 0);
    const restore = await jalan(MYSQL, [...base, target], dump.stdout);
    assert.equal(restore.code, 0, `restore gagal: ${restore.stderr.slice(0, 500)}`);
    const [{ asal }] = await query('SELECT COUNT(*) AS asal FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()');
    const [{ pulih }] = await query('SELECT COUNT(*) AS pulih FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ?', [target]);
    assert.equal(Number(pulih), Number(asal), 'jumlah trigger hasil restore = asal');
  },
);

after(async () => {
  if (bisaDump) await query(`DROP DATABASE IF EXISTS \`${target}\``).catch(() => {});
  await pool.end();
});
