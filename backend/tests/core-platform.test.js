/**
 * Uji INTI PLATFORM & KEAMANAN (audit perbaikan):
 *  - fungsi murni: penjaga URL untuk IPv4 terbungkus IPv6 (bentuk heksa), rentang tanggal
 *    zona WIB, error handler (ZodError → 422, respons yang sudah terkirim).
 *  - E2E dalam proses (createApp().listen(0)) terhadap DATABASE UJI:
 *    penghitung salah password atomik, refresh paralel antar-tab bukan "pencurian",
 *    pemakaian ulang token lama tetap terdeteksi, reset password mencabut sesi dengan alasan,
 *    daftar sesi satu baris per perangkat, validasi lampiran & log akses RM.
 *
 *   DB_PORT=3307 DB_NAME=audit_core node --test tests/core-platform.test.js
 * Bagian E2E dilewati bila DB tidak terjangkau / memakai port 3306 (DB kerja).
 * Data uji berawalan "tcore" dan dibersihkan di akhir.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { z } from 'zod';

process.env.NODE_ENV = 'test';
process.env.APP_KEY ??= 'x'.repeat(40);
process.env.JWT_ACCESS_SECRET ??= 'a'.repeat(40);
process.env.JWT_REFRESH_SECRET ??= 'b'.repeat(40);

const { ipKind, assertUrlAman } = await import('../src/core/url-guard.js');
const { errorHandler } = await import('../src/middlewares/error-handler.js');
const { tanggalRange } = await import('../src/modules/keamanan/module.js');
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');

// ---- Fungsi murni ----------------------------------------------------------------
test('URL guard: IPv4 terbungkus IPv6 (bentuk heksa hasil normalisasi URL) tidak lolos sebagai publik', async () => {
  // new URL() menormalkan [::ffff:127.0.0.1] → [::ffff:7f00:1]
  assert.equal(new URL('http://[::ffff:127.0.0.1]/').hostname, '[::ffff:7f00:1]');
  assert.equal(ipKind('::ffff:7f00:1'), 'privat');
  assert.equal(ipKind('::ffff:a9fe:a9fe'), 'terlarang'); // 169.254.169.254 (metadata cloud)
  assert.equal(ipKind('64:ff9b::a9fe:a9fe'), 'terlarang'); // NAT64
  assert.equal(ipKind('::7f00:1'), 'privat'); // IPv4-compatible
  assert.equal(ipKind('::ffff:808:808'), 'publik'); // 8.8.8.8
  assert.equal(ipKind('2606:4700::1111'), 'publik');
  await assert.rejects(assertUrlAman('https://[::ffff:169.254.169.254]/latest/meta-data', { label: 'X', mode: 'DEV' }), /tidak diizinkan/);
  await assert.rejects(assertUrlAman('https://[::ffff:127.0.0.1]:3306/', { label: 'X', mode: 'PROD' }), /jaringan lokal/);
});

test('Rentang tanggal log keamanan memakai tanggal WIB (bukan UTC) & menolak rentang terbalik', () => {
  // 05.30 WIB tanggal 5 = 22.30 UTC tanggal 4 → "hari ini" tetap tanggal 5.
  const pagi = new Date(2026, 10, 5, 5, 30);
  const r = tanggalRange({}, 7, pagi);
  assert.equal(r.sampai, '2026-11-05');
  assert.equal(r.dari, '2026-10-29');
  assert.throws(() => tanggalRange({ dari: '2026-11-05', sampai: '2026-11-01' }), (e) => e.status === 400);
  assert.throws(() => tanggalRange({ dari: '2024-01-01', sampai: '2026-01-01' }), (e) => e.status === 400);
});

function fakeRes() {
  const res = { statusCode: 200, headersSent: false, body: null };
  res.status = (s) => ((res.statusCode = s), res);
  res.json = (b) => ((res.body = b), res);
  return res;
}

test('Error handler: ZodError dari service → 422 dengan detail field (bukan 500)', () => {
  const r = z.object({ entitas_id: z.number() }).safeParse({ entitas_id: 'x' });
  const res = fakeRes();
  errorHandler(r.error, { id: 'req-1', method: 'POST', originalUrl: '/x' }, res, () => assert.fail('next tidak boleh dipanggil'));
  assert.equal(res.statusCode, 422);
  assert.equal(res.body.error.code, 'VALIDATION_ERROR');
  assert.ok(res.body.error.details.entitas_id);
});

test('Error handler: respons yang sudah terkirim diteruskan ke next (tidak menulis JSON lagi)', () => {
  const res = fakeRes();
  res.headersSent = true;
  let diteruskan = null;
  errorHandler(new Error('stream putus'), { id: 'r', method: 'GET', originalUrl: '/x' }, res, (e) => (diteruskan = e));
  assert.equal(diteruskan?.message, 'stream putus');
  assert.equal(res.body, null);
});

// ---- E2E -------------------------------------------------------------------------
let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    dbOk = Boolean(await queryOne("SELECT 1 AS ada FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sesi' AND COLUMN_NAME = 'keluarga'"));
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 160 tidak tersedia' };

const U = `tcore${Date.now().toString().slice(-6)}`;
const PASS = 'TesInti12345';
let server;
let base;
let adminCookie;
let userId;

after(async () => {
  if (dbOk) {
    try {
      if (userId) {
        await query('DELETE FROM sesi WHERE pengguna_id = ?', [userId]);
        await query('DELETE FROM pengguna WHERE id = ?', [userId]);
      }
    } catch (err) {
      console.error('bersih-bersih gagal:', err.message);
    }
  }
  server?.close();
  await pool.end();
});

/** Ambil nilai cookie dari header Set-Cookie. */
const ambilCookie = (res, nama) => {
  for (const c of res.headers.getSetCookie?.() ?? []) {
    const m = new RegExp(`^${nama}=([^;]*)`).exec(c);
    if (m) return m[1];
  }
  return null;
};

const kirim = (path, { method = 'GET', body, cookie = adminCookie } = {}) =>
  fetch(`${base}${path}`, {
    method,
    headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null), res: r }));

test('E2E: siapkan server & pengguna uji', opts, async () => {
  const { createApp } = await import('../src/app.js');
  const admin = await queryOne("SELECT u.id, u.token_versi FROM pengguna u JOIN peran r ON r.id = u.peran_id WHERE r.kode = 'SUPERADMIN' AND u.deleted_at IS NULL ORDER BY u.id LIMIT 1");
  assert.ok(admin, 'akun Super Admin hasil seed tidak ada');
  adminCookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  const peran = await queryOne("SELECT id FROM peran WHERE kode = 'PENDAFTARAN'");
  const r = await query('INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, ?, ?)', [U, 'Uji Inti', await bcrypt.hash(PASS, 4), peran.id]);
  userId = r.insertId;
  server = createApp().listen(0);
  await new Promise((res) => server.once('listening', res));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
});

test('E2E: salah password paralel tetap terhitung (akun terkunci tepat di batas)', opts, async () => {
  const { getKebijakan } = await import('../src/modules/auth/password-policy.js');
  const { maks_gagal_login: maks } = await getKebijakan();
  await query('UPDATE pengguna SET gagal_login = ?, terkunci_sampai = NULL WHERE id = ?', [maks - 2, userId]);
  const salah = () => kirim('/auth/login', { method: 'POST', body: { username: U, password: 'salah-sekali-1' }, cookie: '' });
  const hasil = await Promise.all([salah(), salah()]);
  for (const h of hasil) assert.equal(h.status, 401);
  const row = await queryOne('SELECT gagal_login, terkunci_sampai FROM pengguna WHERE id = ?', [userId]);
  assert.ok(row.terkunci_sampai, 'dua percobaan paralel harus mencapai batas & mengunci akun');
  assert.equal(row.gagal_login, 0);
  await query('UPDATE pengguna SET gagal_login = 0, terkunci_sampai = NULL WHERE id = ?', [userId]);
});

let rtAwal;
test('E2E: refresh paralel dari beberapa tab (cookie sama) tidak dianggap pencurian', opts, async () => {
  const login = await kirim('/auth/login', { method: 'POST', body: { username: U, password: PASS }, cookie: '' });
  assert.equal(login.status, 200, JSON.stringify(login.json));
  rtAwal = ambilCookie(login.res, 'simrs_rt');
  assert.ok(rtAwal);
  const refresh = () => kirim('/auth/refresh', { method: 'POST', cookie: `simrs_rt=${rtAwal}` });
  const [a, b] = await Promise.all([refresh(), refresh()]);
  assert.equal(a.status, 200, JSON.stringify(a.json));
  assert.equal(b.status, 200, JSON.stringify(b.json));
  const curi = await queryOne("SELECT COUNT(*) AS n FROM sesi WHERE pengguna_id = ? AND revoked_alasan = 'PENCURIAN'", [userId]);
  assert.equal(Number(curi.n), 0);
  // Sesi saya: satu baris per perangkat walau keluarga punya >1 token aktif.
  const at = ambilCookie(b.res, 'simrs_at');
  const sesi = await kirim('/auth/sesi', { cookie: `simrs_at=${at}` });
  assert.equal(sesi.status, 200);
  assert.equal(sesi.json.data.length, 1);
});

test('E2E: token lama yang dipakai ulang setelah masa toleransi tetap terdeteksi sebagai pencurian', opts, async () => {
  await query("UPDATE sesi SET revoked_at = NOW() - INTERVAL 5 MINUTE WHERE token_hash = SHA2(?, 256)", [rtAwal]);
  const r = await kirim('/auth/refresh', { method: 'POST', cookie: `simrs_rt=${rtAwal}` });
  assert.equal(r.status, 401);
  const aktif = await queryOne('SELECT COUNT(*) AS n FROM sesi WHERE pengguna_id = ? AND revoked_at IS NULL', [userId]);
  assert.equal(Number(aktif.n), 0, 'semua sesi pengguna harus dicabut');
});

test('E2E: reset password oleh admin mencabut sesi dengan alasan PASSWORD (bukan dianggap pencurian)', opts, async () => {
  const login = await kirim('/auth/login', { method: 'POST', body: { username: U, password: PASS }, cookie: '' });
  assert.equal(login.status, 200);
  const rt = ambilCookie(login.res, 'simrs_rt');
  const r = await kirim(`/pengguna/${userId}/reset-password`, { method: 'POST', body: { password: 'BaruSekali123' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const row = await queryOne('SELECT revoked_alasan FROM sesi WHERE token_hash = SHA2(?, 256)', [rt]);
  assert.equal(row.revoked_alasan, 'PASSWORD');
  const ref = await kirim('/auth/refresh', { method: 'POST', cookie: `simrs_rt=${rt}` });
  assert.equal(ref.status, 401);
  const curi = await queryOne("SELECT COUNT(*) AS n FROM sesi WHERE pengguna_id = ? AND revoked_alasan = 'PENCURIAN' AND token_hash = SHA2(?, 256)", [userId, rt]);
  assert.equal(Number(curi.n), 0);
});

test('E2E: lampiran data-url — isian salah 422 (bukan 500), kunjungan tidak ada 404', opts, async () => {
  const salah = await kirim('/lampiran/data-url', { method: 'POST', body: { entitas: 'kunjungan' } });
  assert.equal(salah.status, 422, JSON.stringify(salah.json));
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const tidakAda = await kirim('/lampiran/data-url', { method: 'POST', body: { dataUrl: png, entitas: 'kunjungan', entitas_id: 987654321 } });
  assert.equal(tidakAda.status, 404, JSON.stringify(tidakAda.json));
  const daftar = await kirim('/lampiran?entitas=kunjungan&entitas_id=abc');
  assert.equal(daftar.status, 400);
});

test('E2E: log akses RM — filter id tidak valid ditolak 400 (bukan galat SQL 500)', opts, async () => {
  const r = await kirim('/keamanan/akses-rm?pasien_id=abc');
  assert.equal(r.status, 400, JSON.stringify(r.json));
  const ok = await kirim('/keamanan/akses-rm');
  assert.equal(ok.status, 200);
  const terbalik = await kirim('/keamanan/login-log?dari=2026-11-05&sampai=2026-11-01');
  assert.equal(terbalik.status, 400);
});
