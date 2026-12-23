/**
 * Uji portal pasien: 3 cara masuk (password, kode WhatsApp, kode email) + saklar Super Admin.
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/portal-login.test.js
 * Butuh DB uji (bukan 3306) dengan migrasi 803.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.PORTAL_OTP_DEBUG = '1';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM portal_akun LIMIT 1');
    await queryOne('SELECT metode FROM portal_sesi LIMIT 1');
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 803 tidak tersedia' };

const T = Date.now().toString(36).slice(-6).toUpperCase();
// NIK berstruktur valid & unik: 3171 01 + 140368 (14-03-1968) + urut acak 4 digit.
const URUT = String(1000 + (Date.now() % 8999)).padStart(4, '0');
const NIK = `317101140368${URUT}`;
const TGL = '1968-03-14';
const PW = `RahasiaUji${URUT}x`;
let pasienId;
let server;
let base;
const integrasiLama = {};
let pengaturanLama;

async function call(method, path, body, cookie) {
  const res = await fetch(base + path, {
    method,
    headers: { 'X-Requested-With': 'simrs', 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  const setCookie = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  return { status: res.status, json, cookie: setCookie };
}
async function simpanIntegrasi(kode, aktif) {
  const { encryptSecret } = await import('../src/core/vault.js');
  const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
  if (!(kode in integrasiLama)) integrasiLama[kode] = await queryOne('SELECT * FROM integrasi WHERE kode = ?', [kode]);
  await query(
    `INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES (?, ?, 'DEV', ?, ?)
     ON DUPLICATE KEY UPDATE aktif = VALUES(aktif)`,
    [kode, aktif ? 1 : 0, JSON.stringify({ url: 'http://127.0.0.1:9/uji', host: '127.0.0.1', port: 9, from: 'uji@rs.test' }), encryptSecret({ token: 'x', password: 'x' })],
  );
  invalidateIntegrasi(kode);
}
async function aturMetode(nilai) {
  const { invalidateSettingsCache } = await import('../src/modules/pengaturan/pengaturan.routes.js');
  await query('INSERT INTO pengaturan (kunci, nilai) VALUES (?, ?) ON DUPLICATE KEY UPDATE nilai = VALUES(nilai)', ['portal_login', JSON.stringify(nilai)]);
  invalidateSettingsCache();
}

let siap = null;
function persiapan() {
  siap ??= (async () => {
    pengaturanLama = await queryOne("SELECT nilai FROM pengaturan WHERE kunci = 'portal_login'");
    await simpanIntegrasi('WHATSAPP', true);
    await simpanIntegrasi('SMTP', true);
    await aturMetode({ password: true, wa: true, email: true });
    const r = await query(
      "INSERT INTO pasien (no_rm, nik, nama, jenis_kelamin, tanggal_lahir, no_hp, email, kewarganegaraan) VALUES (?, ?, ?, 'L', ?, ?, ?, 'Indonesia')",
      [`U${T}`.slice(0, 10), NIK, `PASIEN UJI LOGIN ${T}`, TGL, `+62899${URUT}${URUT.slice(0, 3)}`, `uji.${T.toLowerCase()}@contoh.id`],
    );
    pasienId = r.insertId;
    const { createApp } = await import('../src/app.js');
    server = createApp().listen(0);
    await new Promise((res) => server.once('listening', res));
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
  })();
  return siap;
}

test('metode masuk: ketiga cara aktif sesuai saklar Super Admin, status pengirim dilaporkan', opts, async () => {
  await persiapan();
  const r = await call('GET', '/portal/metode-login');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.data, { password: true, wa: true, email: true, pengirim: { wa: true, email: true } });
});

let sesiKode;
test('kode EMAIL: pasien memilih email → kode ke email, sesi tercatat OTP_EMAIL', opts, async () => {
  await persiapan();
  const m = await call('POST', '/portal/otp/minta', { identitas: NIK, tanggal_lahir: TGL, kanal: 'EMAIL' });
  assert.equal(m.status, 200, JSON.stringify(m.json));
  assert.equal(m.json.data.kanal, 'EMAIL');
  assert.match(m.json.data.tujuan, /^[a-z]{2}\*{3}@contoh\.id$/);
  assert.ok(m.json.data.kode_debug);
  // Identitas tak dikenal → bentuk samaran email yang sama (tanpa enumerasi).
  const palsu = await call('POST', '/portal/otp/minta', { identitas: '3171011403689999', tanggal_lahir: '1901-01-01', kanal: 'EMAIL' });
  assert.equal(palsu.status, 200);
  assert.match(palsu.json.data.tujuan, /^[a-z]{2}\*{3}@[a-z.]+$/);
  assert.equal(palsu.json.data.kode_debug, undefined);

  const v = await call('POST', '/portal/otp/verifikasi', { request_id: m.json.data.request_id, kode: m.json.data.kode_debug });
  assert.equal(v.status, 200, JSON.stringify(v.json));
  sesiKode = v.cookie;
  const k = await call('GET', '/portal/akun/keamanan', undefined, sesiKode);
  assert.equal(k.json.data.punya_password, false);
  assert.equal(k.json.data.metode_sesi, 'OTP_EMAIL');
});

test('buat password: aturan kekuatan, lalu masuk dengan password', opts, async () => {
  await persiapan();
  const lemah = await call('PUT', '/portal/akun/password', { password_baru: 'abcdefgh' }, sesiKode);
  assert.equal(lemah.status, 422);
  assert.match(lemah.json.error.details.password_baru, /huruf dan angka/);
  const pribadi = await call('PUT', '/portal/akun/password', { password_baru: `a${NIK}` }, sesiKode);
  assert.equal(pribadi.status, 422);
  const ok = await call('PUT', '/portal/akun/password', { password_baru: PW }, sesiKode);
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.data.baru, true);
  const row = await queryOne('SELECT password_hash FROM portal_akun WHERE pasien_id = ?', [pasienId]);
  assert.ok(row.password_hash.startsWith('$2'), 'tersimpan sebagai bcrypt');

  const masuk = await call('POST', '/portal/login', { identitas: NIK, tanggal_lahir: TGL, password: PW });
  assert.equal(masuk.status, 200, JSON.stringify(masuk.json));
  const k = await call('GET', '/portal/akun/keamanan', undefined, masuk.cookie);
  assert.equal(k.json.data.metode_sesi, 'PASSWORD');
  // Sesi PASSWORD: ganti password wajib password lama.
  const tanpaLama = await call('PUT', '/portal/akun/password', { password_baru: `${PW}9` }, masuk.cookie);
  assert.equal(tanpaLama.status, 422);
  assert.ok(tanpaLama.json.error.details.password_lama);
});

test('password salah / identitas tak dikenal → pesan sama; 5× salah → dikunci', opts, async () => {
  await persiapan();
  const salah = await call('POST', '/portal/login', { identitas: NIK, tanggal_lahir: TGL, password: 'SalahSekali1' });
  const takDikenal = await call('POST', '/portal/login', { identitas: '3171011403680001', tanggal_lahir: TGL, password: 'SalahSekali1' });
  assert.equal(salah.status, 401);
  assert.equal(takDikenal.status, 401);
  assert.equal(salah.json.error.message, takDikenal.json.error.message, 'tidak membocorkan apakah akun ada');
  for (let i = 0; i < 4; i++) assert.equal((await call('POST', '/portal/login', { identitas: NIK, tanggal_lahir: TGL, password: `Salah${i}xx1` })).status, 401);
  const terkunci = await call('POST', '/portal/login', { identitas: NIK, tanggal_lahir: TGL, password: PW });
  assert.equal(terkunci.status, 401, 'password benar tetap ditolak selama terkunci');
  assert.ok((await queryOne('SELECT terkunci_sampai FROM portal_akun WHERE pasien_id = ?', [pasienId])).terkunci_sampai);
});

// ---- Super Admin: reset password portal pasien -------------------------------------------------------
async function kukiStaf(izin) {
  const jwt = (await import('jsonwebtoken')).default;
  let u;
  if (izin === 'admin') u = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  else {
    const pr = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, ?)', [`UJPL_${T}`, `Uji portal login ${T}`, JSON.stringify(izin)]);
    stafUji.peran = pr.insertId;
    const r = await query('INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, ?, ?)', [`ujpl.${T}`.toLowerCase(), `Uji ${T}`, 'x', pr.insertId]);
    stafUji.pengguna = r.insertId;
    u = await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [r.insertId]);
  }
  return `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
}
const stafUji = {};

test('Super Admin reset password: alasan wajib, password sementara sekali tampil, sesi lama keluar, pasien wajib ganti', opts, async () => {
  await persiapan();
  await aturMetode({ password: true, wa: true, email: true });
  await simpanIntegrasi('SMTP', true);
  const admin = await kukiStaf('admin');
  const biasa = await kukiStaf(['pasien.lihat', 'pendaftaran.lihat']);
  assert.equal((await call('GET', `/portal/admin/pasien/${pasienId}/akun`, undefined, biasa)).status, 403, 'bukan Super Admin');
  assert.equal((await call('POST', `/portal/admin/pasien/${pasienId}/akun/password`, { alasan: 'lupa password' }, biasa)).status, 403);

  const st0 = await call('GET', `/portal/admin/pasien/${pasienId}/akun`, undefined, admin);
  assert.equal(st0.status, 200);
  assert.equal(st0.json.data.terkunci, true, 'akun masih terkunci dari uji salah password');

  assert.equal((await call('POST', `/portal/admin/pasien/${pasienId}/akun/password`, { alasan: '' }, admin)).status, 422, 'alasan wajib');
  const lemah = await call('POST', `/portal/admin/pasien/${pasienId}/akun/password`, { password_baru: 'abcdefgh', alasan: 'Pasien lupa password, cek KTP' }, admin);
  assert.equal(lemah.status, 422);

  const r = await call('POST', `/portal/admin/pasien/${pasienId}/akun/password`, { alasan: 'Pasien lupa password, cek KTP' }, admin);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const sementara = r.json.data.password_sementara;
  assert.match(sementara, /^[A-Za-z2-9]{10}$/);
  assert.equal(r.json.data.status.wajib_ganti, true);
  assert.equal(r.json.data.status.terkunci, false, 'kunci dibuka saat reset');
  assert.equal(r.json.data.status.sesi_aktif, 0, 'semua sesi portal pasien dikeluarkan');
  assert.equal((await call('GET', '/portal/akun/keamanan', undefined, sesiKode)).status, 401, 'sesi lama tidak berlaku');
  const au = await queryOne("SELECT data FROM audit_log WHERE aksi = 'RESET_PW_PORTAL' AND entitas_id = ? ORDER BY id DESC LIMIT 1", [pasienId]);
  assert.ok(au, 'tercatat di jejak audit');
  assert.ok(!JSON.stringify(au.data).includes(sementara), 'password tidak pernah dicatat');

  // Pasien masuk dengan password sementara → diminta ganti; password lama tidak perlu diketik ulang.
  const masuk = await call('POST', '/portal/login', { identitas: NIK, tanggal_lahir: TGL, password: sementara });
  assert.equal(masuk.status, 200, JSON.stringify(masuk.json));
  assert.equal(masuk.json.data.wajib_ganti_password, true);
  assert.equal((await call('PUT', '/portal/akun/password', { password_baru: sementara }, masuk.cookie)).status, 422, 'tidak boleh sama dengan password sementara');
  const ganti = await call('PUT', '/portal/akun/password', { password_baru: `Baru${PW}` }, masuk.cookie);
  assert.equal(ganti.status, 200, JSON.stringify(ganti.json));
  const st1 = await call('GET', `/portal/admin/pasien/${pasienId}/akun`, undefined, admin);
  assert.equal(st1.json.data.wajib_ganti, false);
  const lagi = await call('POST', '/portal/login', { identitas: NIK, tanggal_lahir: TGL, password: `Baru${PW}` });
  assert.equal(lagi.json.data.wajib_ganti_password, false);

  // Hapus password → kembali masuk hanya dengan kode.
  const h = await call('POST', `/portal/admin/pasien/${pasienId}/akun/hapus-password`, { alasan: 'Permintaan pasien, cek KTP' }, admin);
  assert.equal(h.status, 200);
  assert.equal(h.json.data.punya_password, false);
  // (tidak memanggil /portal/login lagi: pembatas 10 percobaan / 15 menit per IP sudah hampir habis di uji ini)
  assert.equal(await queryOne('SELECT pasien_id FROM portal_akun WHERE pasien_id = ?', [pasienId]), null);
});

test('Super Admin mematikan metode: password & kode WA ditolak, tidak tampil di layar masuk', opts, async () => {
  await persiapan();
  await aturMetode({ password: false, wa: false, email: true });
  const m = await call('GET', '/portal/metode-login');
  assert.deepEqual({ ...m.json.data, pengirim: undefined }, { password: false, wa: false, email: true, pengirim: undefined });
  const pw = await call('POST', '/portal/login', { identitas: NIK, tanggal_lahir: TGL, password: PW });
  assert.equal(pw.status, 403);
  assert.equal(pw.json.error.code, 'METODE_LOGIN_NONAKTIF');
  const wa = await call('POST', '/portal/otp/minta', { identitas: NIK, tanggal_lahir: TGL, kanal: 'WA' });
  assert.equal(wa.status, 403);
  // Kanal pengirim mati → tetap ditawarkan (saklar Super Admin yang menentukan), status pengirim dilaporkan.
  await simpanIntegrasi('SMTP', false);
  const m2 = (await call('GET', '/portal/metode-login')).json.data;
  assert.equal(m2.email, true);
  assert.equal(m2.pengirim.email, false);
});

after(async () => {
  if (!dbOk) return pool.end();
  const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
  const { invalidateSettingsCache } = await import('../src/modules/pengaturan/pengaturan.routes.js');
  if (stafUji.pengguna) await query('DELETE FROM pengguna WHERE id = ?', [stafUji.pengguna]).catch(() => {});
  if (stafUji.peran) await query('DELETE FROM peran WHERE id = ?', [stafUji.peran]).catch(() => {});
  if (pasienId) {
    await query("DELETE FROM notifikasi_antrian WHERE pasien_id = ?", [pasienId]).catch(() => {});
    await query('DELETE FROM pasien WHERE id = ?', [pasienId]).catch(() => {});
  }
  for (const [kode, lama] of Object.entries(integrasiLama)) {
    if (lama) await query('UPDATE integrasi SET aktif = ?, mode = ?, konfigurasi = ?, rahasia = ? WHERE kode = ?', [lama.aktif, lama.mode, lama.konfigurasi, lama.rahasia, kode]);
    else await query('DELETE FROM integrasi WHERE kode = ?', [kode]);
    invalidateIntegrasi(kode);
  }
  if (pengaturanLama) await query("UPDATE pengaturan SET nilai = ? WHERE kunci = 'portal_login'", [typeof pengaturanLama.nilai === 'string' ? pengaturanLama.nilai : JSON.stringify(pengaturanLama.nilai)]);
  else await query("DELETE FROM pengaturan WHERE kunci = 'portal_login'");
  invalidateSettingsCache();
  server?.close();
  await pool.end();
});

