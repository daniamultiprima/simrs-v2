/**
 * Opsi koneksi MySQL (src/db/opsi-koneksi.js).
 *
 * Regresi yang dicegah: mysql2 ≥ 3.25 menolak mengambil kunci RSA server lewat TCP tanpa TLS. Akun
 * `caching_sha2_password` (bawaan MySQL 8) yang cache autentikasinya kosong — mis. setelah MySQL restart —
 * gagal login ("PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED") kecuali koneksi memakai kanal aman (TLS/socket).
 * Tes integrasi mereproduksinya dengan FLUSH PRIVILEGES (mengosongkan cache seperti restart).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import mysql from 'mysql2/promise';
import { opsiKoneksiDb, argumenKlienMysql, bendera } from '../src/db/opsi-koneksi.js';

test('opsiKoneksiDb: TCP bawaan, socket menggantikan host/port, TLS dengan/tanpa CA', () => {
  assert.deepEqual(opsiKoneksiDb({ DB_USER: 'u', DB_PASSWORD: 'p', DB_HOST: 'db', DB_PORT: '3310' }), {
    user: 'u', password: 'p', host: 'db', port: 3310,
  });
  assert.deepEqual(opsiKoneksiDb({}), { user: 'root', password: '', host: '127.0.0.1', port: 3306 });

  const soket = opsiKoneksiDb({ DB_USER: 'u', DB_SOCKET: '/var/run/mysqld/mysqld.sock', DB_HOST: 'db', DB_PORT: 3310 });
  assert.equal(soket.socketPath, '/var/run/mysqld/mysqld.sock');
  assert.equal(soket.host, undefined);
  assert.equal(soket.port, undefined);
  assert.equal(opsiKoneksiDb({ DB_SOCKET: '  ' }).socketPath, undefined, 'socket kosong diabaikan');

  assert.deepEqual(opsiKoneksiDb({ DB_SSL: 'true' }).ssl, { rejectUnauthorized: false });
  assert.equal(opsiKoneksiDb({ DB_SSL: 'false' }).ssl, undefined);
  assert.equal(opsiKoneksiDb({}).ssl, undefined);
  for (const v of ['1', 'true', 'TRUE', 'ya', 'on']) assert.equal(bendera(v), true, v);
  for (const v of ['', '0', 'false', 'tidak', undefined]) assert.equal(bendera(v), false, String(v));
});

test('opsiKoneksiDb: DB_SSL_CA dibaca dan rantai sertifikat diverifikasi', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const f = path.join(os.tmpdir(), `uji-ca-${process.pid}.pem`);
  fs.writeFileSync(f, '-----BEGIN CERTIFICATE-----\nUJI\n-----END CERTIFICATE-----\n');
  try {
    const o = opsiKoneksiDb({ DB_SSL: '1', DB_SSL_CA: f });
    assert.match(o.ssl.ca, /BEGIN CERTIFICATE/);
    assert.equal(o.ssl.rejectUnauthorized, true);
    assert.equal(o.ssl.checkServerIdentity(), undefined, 'nama host tidak dicocokkan (setara VERIFY_CA)');
  } finally {
    fs.unlinkSync(f);
  }
  assert.throws(() => opsiKoneksiDb({ DB_SSL: '1', DB_SSL_CA: '/tidak/ada/ca.pem' }), /ENOENT/);
});

test('argumenKlienMysql: setara opsi driver, tanpa password', () => {
  assert.deepEqual(argumenKlienMysql({ DB_USER: 'u', DB_PASSWORD: 'rahasia', DB_HOST: 'db', DB_PORT: '3310' }), ['-h', 'db', '-P', '3310', '-u', 'u']);
  assert.deepEqual(argumenKlienMysql({ DB_USER: 'u', DB_SOCKET: '/s.sock' }), ['--socket', '/s.sock', '-u', 'u']);
  assert.deepEqual(argumenKlienMysql({ DB_USER: 'u', DB_SSL: 'true' }), ['-h', '127.0.0.1', '-P', '3306', '-u', 'u', '--ssl-mode=REQUIRED']);
  assert.deepEqual(argumenKlienMysql({ DB_USER: 'u', DB_SSL: 'true', DB_SSL_CA: '/ca.pem' }), ['-h', '127.0.0.1', '-P', '3306', '-u', 'u', '--ssl-mode=VERIFY_CA', '--ssl-ca=/ca.pem']);
  assert.ok(!argumenKlienMysql({ DB_PASSWORD: 'rahasia' }).some((a) => a.includes('rahasia')));
});

test('integrasi: caching_sha2_password dengan cache kosong — TCP polos ditolak, TLS berhasil', async (t) => {
  const admin = await mysql.createConnection(opsiKoneksiDb(process.env)).catch(() => null);
  if (!admin) return t.skip('MySQL uji tidak tersedia');
  const [[{ v }]] = await admin.query('SELECT VERSION() AS v');
  if (/mariadb/i.test(v)) {
    await admin.end();
    return t.skip('MariaDB tidak memakai caching_sha2_password');
  }
  const user = `uji_sha2_${process.pid}`;
  const pass = crypto.randomBytes(12).toString('hex');
  await admin.query(`CREATE USER ?@'%' IDENTIFIED WITH caching_sha2_password BY ?`, [user, pass]);
  try {
    await admin.query('FLUSH PRIVILEGES'); // kosongkan cache autentikasi (setara MySQL restart)
    const dasar = { ...opsiKoneksiDb({ ...process.env, DB_SSL: '' }), user, password: pass };

    await assert.rejects(mysql.createConnection(dasar), (e) => e.code === 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED');

    const tls = await mysql.createConnection({ ...opsiKoneksiDb({ ...process.env, DB_SSL: 'true' }), user, password: pass });
    const [[r]] = await tls.query("SELECT CURRENT_USER() AS u, (SELECT VARIABLE_VALUE FROM performance_schema.session_status WHERE VARIABLE_NAME = 'Ssl_cipher') AS c");
    assert.match(r.u, new RegExp(`^${user}@`));
    assert.ok(r.c, 'sesi memakai TLS');
    await tls.end();
  } finally {
    await admin.query('DROP USER IF EXISTS ?@\'%\'', [user]);
    await admin.end();
  }
});
