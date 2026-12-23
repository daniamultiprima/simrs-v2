/**
 * Uji APLIKASI PETUGAS (N2-30): Web Push (RFC 8291/8292) + worklist "Pasien saya".
 *
 *  1. Enkripsi aes128gcm cocok PERSIS dengan vektor uji RFC 8291 Lampiran A; token VAPID ES256 terverifikasi.
 *  2. Integrasi WEB_PUSH nonaktif → 503 INTEGRASI_NONAKTIF; izin → 403; validasi → 422; konflik → 409.
 *  3. Admin membangkitkan kunci VAPID; perangkat berlangganan (terikat keluarga sesi) ke SERVER PUSH TIRUAN
 *     lokal; pekerja mengirim notifikasi konsul / RRT / CPPT / TTE (sekali per peristiwa), isi terdekripsi
 *     TANPA data pasien; 410 → langganan dihapus; logout (sesi dicabut) → langganan dihapus.
 *  4. Worklist "Pasien saya": hubungan DPJP + tugas tertunda; penugasan diri (201/409/404).
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/aplikasi-petugas.test.js
 * Bagian DB dilewati bila DB tidak terjangkau atau DB_PORT=3306.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const WP = await import('../src/modules/aplikasi-petugas/webpush.js');
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');

// ---------------------------------------------------------------------------------------------
// 1. Fungsi murni
// ---------------------------------------------------------------------------------------------
const u = (s) => Buffer.from(s, 'base64url');

test('RFC 8291 Lampiran A: badan aes128gcm sama persis dengan vektor uji', () => {
  const body = WP.enkripsiIsi(
    u('V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24'),
    { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
    { salt: u('DGv6ra1nlYgDCS1FRnbzlw'), asPrivate: u('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw') },
  );
  assert.equal(
    body.toString('base64url'),
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
  );
  const plain = WP.dekripsiIsi(body, { uaPrivate: u('q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94'), auth: 'BTBZMqHH6r4Tts7J_aSIgg' });
  assert.equal(plain.toString(), 'When I grow up, I want to be a watermelon');
});

test('VAPID: pasangan kunci valid, token ES256 terverifikasi, exp ≤ 24 jam', () => {
  const k = WP.bangkitkanKunciVapid();
  assert.ok(WP.kunciVapidValid(k.publicKey, k.privateKey));
  assert.equal(WP.kunciVapidValid(WP.bangkitkanKunciVapid().publicKey, k.privateKey), false);
  const t = WP.tokenVapid({ audience: 'https://fcm.googleapis.com', subject: 'mailto:it@rs.id', ...k, expDetik: 999_999 });
  const klaim = WP.verifikasiTokenVapid(t, k.publicKey);
  assert.equal(klaim.aud, 'https://fcm.googleapis.com');
  assert.equal(klaim.sub, 'mailto:it@rs.id');
  assert.ok(klaim.exp - Date.now() / 1000 <= 24 * 3600 + 1);
  assert.equal(WP.verifikasiTokenVapid(t, WP.bangkitkanKunciVapid().publicKey), null);
  assert.equal(WP.p256dhValid(k.publicKey), true);
  assert.equal(WP.p256dhValid(Buffer.alloc(65, 4).toString('base64url')), false);
  assert.throws(() => WP.enkripsiIsi('x'.repeat(WP.MAKS_ISI_BYTE + 1), { p256dh: k.publicKey, auth: crypto.randomBytes(16).toString('base64url') }));
});

// ---------------------------------------------------------------------------------------------
// 2–4. Integrasi dengan DB + server push tiruan
// ---------------------------------------------------------------------------------------------
let dbOk = Number(env.DB_PORT) !== 3306;
let ctx = null;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM push_langganan LIMIT 1');
    await queryOne('SELECT 1 FROM pasien_saya_penugasan LIMIT 1');
    ctx = {
      unit: await queryOne("SELECT id FROM unit WHERE jenis = 'POLI' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1"),
      penjamin: await queryOne('SELECT id FROM penjamin WHERE deleted_at IS NULL ORDER BY id LIMIT 1'),
      pasien: await queryOne('SELECT id, nama, no_rm FROM pasien WHERE is_rahasia = 0 AND deleted_at IS NULL ORDER BY id LIMIT 1'),
    };
    if (!ctx.unit || !ctx.penjamin || !ctx.pasien) dbOk = false;
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 718 tidak tersedia' };

const T = Date.now().toString(36).slice(-6).toUpperCase();
const ids = { peran: [], pengguna: [], nakes: [], kunjungan: [], lampiran: [] };
const cookies = {};
let server;
let base;
let mock;
let mockBase;
const diterima = []; // permintaan yang diterima server push tiruan
let integrasiAwal = null;
let PUSH;
let invalidate;

async function buatPeran(kode, izin) {
  const r = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, ?)', [`UJAP_${kode}_${T}`, `Uji AP ${kode} ${T}`, JSON.stringify(izin)]);
  ids.peran.push(r.insertId);
  return r.insertId;
}
async function buatPengguna(nama, peranId, { nakesId = null, fam = true } = {}) {
  const r = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id, nakes_id) VALUES (?, ?, 'x', ?, ?)", [`ujap.${nama}.${T}`.toLowerCase(), `Uji ${nama}`, peranId, nakesId]);
  ids.pengguna.push(r.insertId);
  const pg = await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [r.insertId]);
  let keluarga = null;
  if (fam) {
    keluarga = Number(`9${Date.now() % 1e9}${ids.pengguna.length}`);
    await query('INSERT INTO sesi (pengguna_id, keluarga, token_hash, expired_at) VALUES (?, ?, ?, NOW() + INTERVAL 1 DAY)', [pg.id, keluarga, crypto.randomBytes(32).toString('hex')]);
  }
  const payload = { sub: String(pg.id), ver: pg.token_versi, mfa: 1, ...(keluarga ? { fam: keluarga } : {}) };
  cookies[nama] = `simrs_at=${jwt.sign(payload, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
  return { id: pg.id, keluarga };
}
async function call(siapa, method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { 'X-Requested-With': 'simrs', Cookie: cookies[siapa], ...(body ? { 'Content-Type': 'application/json' } : {}), 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) Chrome/130.0' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}
/** "Peramban" uji: pasangan kunci ECDH + auth secret. */
function peramban(path) {
  const e = crypto.createECDH('prime256v1');
  e.generateKeys();
  const auth = crypto.randomBytes(16).toString('base64url');
  return { priv: e.getPrivateKey(), auth, endpoint: `${mockBase}${path}`, keys: { p256dh: e.getPublicKey().toString('base64url'), auth } };
}

let siap = null;
function persiapan() {
  siap ??= (async () => {
    PUSH = await import('../src/modules/aplikasi-petugas/push.service.js');
    ({ invalidateIntegrasi: invalidate } = await import('../src/core/integrasi.js'));
    integrasiAwal = await queryOne("SELECT * FROM integrasi WHERE kode = 'WEB_PUSH'");
    await query("DELETE FROM integrasi WHERE kode = 'WEB_PUSH'");
    invalidate('WEB_PUSH');

    const { createApp } = await import('../src/app.js');
    server = createApp().listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}/api/v1`;

    mock = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        diterima.push({ path: req.url, headers: req.headers, body: Buffer.concat(chunks) });
        res.writeHead(req.url.includes('/hilang') ? 410 : 201).end();
      });
    });
    mock.listen(0, '127.0.0.1');
    await new Promise((r) => mock.once('listening', r));
    mockBase = `http://127.0.0.1:${mock.address().port}`;

    const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
    cookies.sa = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;

    const nk = await query("INSERT INTO nakes (kode, nama, profesi) VALUES (?, ?, 'DOKTER')", [`UJAP${T}`, `Dokter Uji AP ${T}`]);
    ids.nakes.push(nk.insertId);
    const nk2 = await query("INSERT INTO nakes (kode, nama, profesi) VALUES (?, ?, 'DOKTER')", [`UJAQ${T}`, `Dokter Peminta ${T}`]);
    ids.nakes.push(nk2.insertId);
    ctx.nakes = nk.insertId;
    ctx.nakes2 = nk2.insertId;

    const IZIN = ['notifikasi_push.terima', 'pasien_saya.lihat', 'rme.verifikasi', 'konsul.jawab', 'rrt.respon'];
    ctx.dokter = await buatPengguna('dokter', await buatPeran('DOK', IZIN), { nakesId: ctx.nakes });
    ctx.tanpaFam = await buatPengguna('tanpafam', await buatPeran('TF', IZIN), { fam: false });
    ctx.biasa = await buatPengguna('biasa', await buatPeran('BIASA', ['dashboard.lihat']));

    const k = await query(
      "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, 'RJ', ?, ?, ?, 'DILAYANI', NOW())",
      [`UJAP-${T}`, ctx.pasien.id, ctx.unit.id, ctx.nakes, ctx.penjamin.id],
    );
    ids.kunjungan.push(k.insertId);
    ctx.kunjungan = k.insertId;
    const kSelesai = await query(
      "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, 'RJ', ?, ?, ?, 'SELESAI', NOW())",
      [`UJAQ-${T}`, ctx.pasien.id, ctx.unit.id, ctx.nakes2, ctx.penjamin.id],
    );
    ids.kunjungan.push(kSelesai.insertId);
    ctx.kunjunganSelesai = kSelesai.insertId;
  })();
  return siap;
}

test('integrasi nonaktif → 503 INTEGRASI_NONAKTIF; tanpa izin → 403', opts, async () => {
  await persiapan();
  const r = await call('dokter', 'GET', '/aplikasi-petugas/push/kunci');
  assert.equal(r.status, 503);
  assert.equal(r.json.error.code, 'INTEGRASI_NONAKTIF');
  const b = peramban('/x');
  const s = await call('dokter', 'POST', '/aplikasi-petugas/push/langganan', { endpoint: b.endpoint, keys: b.keys, vapid_kunci: 'A'.repeat(87) });
  assert.equal(s.status, 503);
  assert.equal((await call('biasa', 'GET', '/aplikasi-petugas/push/kunci')).status, 403);
  assert.equal((await call('biasa', 'GET', '/aplikasi-petugas/pasien-saya')).status, 403);
  assert.equal((await call('dokter', 'GET', '/aplikasi-petugas/push/status')).status, 403);
  assert.equal((await call('dokter', 'POST', '/aplikasi-petugas/push/vapid', {})).status, 403);
  assert.deepEqual(await PUSH.prosesPush(), { lewati: 'nonaktif' });
});

test('admin membangkitkan VAPID (422 subjek, 409 tanpa ganti), aktifkan integrasi', opts, async () => {
  await persiapan();
  assert.equal((await call('sa', 'POST', '/aplikasi-petugas/push/vapid', { subject: 'bukan-kontak' })).status, 422);
  // Belum ada subjek tersimpan & tidak dikirim → 422.
  assert.equal((await call('sa', 'POST', '/aplikasi-petugas/push/vapid', {})).status, 422);
  const r = await call('sa', 'POST', '/aplikasi-petugas/push/vapid', { subject: 'mailto:it@rs-uji.id' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(r.json.data.public_key.length > 80);
  assert.equal(r.json.data.private_key, undefined, 'kunci privat tidak pernah dikirim');
  assert.equal((await call('sa', 'POST', '/aplikasi-petugas/push/vapid', {})).status, 409);
  const row = await queryOne("SELECT aktif, rahasia FROM integrasi WHERE kode = 'WEB_PUSH'");
  assert.equal(Number(row.aktif), 0, 'status aktif tidak diubah oleh pembangkitan kunci');
  assert.ok(!String(row.rahasia).includes(r.json.data.public_key.slice(0, 20)), 'rahasia tersimpan terenkripsi');
  // Masih nonaktif → 503.
  assert.equal((await call('dokter', 'GET', '/aplikasi-petugas/push/kunci')).status, 503);
  await query("UPDATE integrasi SET aktif = 1, mode = 'DEV' WHERE kode = 'WEB_PUSH'");
  invalidate('WEB_PUSH');
  const kunci = await call('dokter', 'GET', '/aplikasi-petugas/push/kunci');
  assert.equal(kunci.status, 200);
  assert.equal(kunci.json.data.public_key, r.json.data.public_key);
  ctx.vapid = r.json.data.public_key;
  const st = await call('sa', 'GET', '/aplikasi-petugas/push/status');
  assert.equal(st.json.data.siap, true);
});

test('langganan: validasi 422, kunci beda 409, sesi tanpa keluarga 409, sukses 201', opts, async () => {
  await persiapan();
  const b = peramban('/kirim/dokter-1');
  ctx.browser = b;
  const rusak = await call('dokter', 'POST', '/aplikasi-petugas/push/langganan', { endpoint: b.endpoint, keys: { p256dh: Buffer.alloc(65, 4).toString('base64url'), auth: b.keys.auth }, vapid_kunci: ctx.vapid });
  assert.equal(rusak.status, 422);
  assert.equal((await call('dokter', 'POST', '/aplikasi-petugas/push/langganan', { endpoint: 'bukan-url', keys: b.keys, vapid_kunci: ctx.vapid })).status, 422);
  assert.equal((await call('dokter', 'POST', '/aplikasi-petugas/push/langganan', { endpoint: 'http://169.254.169.254/latest', keys: b.keys, vapid_kunci: ctx.vapid })).status, 400);
  const beda = await call('dokter', 'POST', '/aplikasi-petugas/push/langganan', { endpoint: b.endpoint, keys: b.keys, vapid_kunci: WP.bangkitkanKunciVapid().publicKey });
  assert.equal(beda.status, 409);
  assert.equal((await call('tanpafam', 'POST', '/aplikasi-petugas/push/langganan', { endpoint: b.endpoint, keys: b.keys, vapid_kunci: ctx.vapid })).status, 409);
  const okR = await call('dokter', 'POST', '/aplikasi-petugas/push/langganan', { endpoint: b.endpoint, keys: b.keys, vapid_kunci: ctx.vapid });
  assert.equal(okR.status, 201, JSON.stringify(okR.json));
  assert.equal(okR.json.data.perangkat, 'Chrome · Android');
  const daftar = await call('dokter', 'GET', '/aplikasi-petugas/push/langganan');
  assert.equal(daftar.json.data.length, 1);
  assert.equal(daftar.json.data[0].endpoint, undefined, 'endpoint tidak dikirim ke frontend');
  assert.equal(daftar.json.data[0].layanan, '127.0.0.1');
  // Mode PROD: host bukan layanan push resmi ditolak.
  await query("UPDATE integrasi SET mode = 'PROD' WHERE kode = 'WEB_PUSH'");
  invalidate('WEB_PUSH');
  const prod = await call('dokter', 'POST', '/aplikasi-petugas/push/langganan', { endpoint: b.endpoint, keys: b.keys, vapid_kunci: ctx.vapid });
  assert.equal(prod.status, 422);
  await query("UPDATE integrasi SET mode = 'DEV' WHERE kode = 'WEB_PUSH'");
  invalidate('WEB_PUSH');
});

test('preferensi: anggota RRT tidak bisa mematikan RRT (422); jenis asing 422', opts, async () => {
  await persiapan();
  assert.equal((await call('dokter', 'PUT', '/aplikasi-petugas/push/preferensi', { nonaktif: ['RRT'] })).status, 422);
  assert.equal((await call('dokter', 'PUT', '/aplikasi-petugas/push/preferensi', { nonaktif: ['ASING'] })).status, 422);
  const r = await call('dokter', 'PUT', '/aplikasi-petugas/push/preferensi', { nonaktif: [] });
  assert.equal(r.status, 200);
  assert.ok(r.json.data.jenis.find((j) => j.kode === 'RRT').wajib);
});

test('pekerja mengirim konsul / RRT / CPPT / TTE sekali saja, isi tanpa data pasien', opts, async () => {
  await persiapan();
  // Peristiwa sumber (dibuat langsung di tabel modul sumber).
  await query(
    "INSERT INTO konsul (no_konsul, kunjungan_id, dari_nakes_id, dari_unit_id, ke_nakes_id, jenis, urgensi, pertanyaan, status) VALUES (?, ?, ?, ?, ?, 'KONSUL', 'CITO', 'Mohon konsul', 'DIMINTA')",
    [`KS-UJAP-${T}`, ctx.kunjungan, ctx.nakes2, ctx.unit.id, ctx.nakes],
  );
  await query("INSERT INTO rrt_aktivasi (no_aktivasi, jenis, pemicu, kunjungan_id, pasien_id, unit_id, lokasi, status, diaktifkan_at) VALUES (?, 'CODE_BLUE', 'MANUAL', ?, ?, ?, 'Bed 3', 'AKTIF', NOW())", [
    `RRT-UJAP-${T}`, ctx.kunjungan, ctx.pasien.id, ctx.unit.id,
  ]);
  await query("INSERT INTO cppt (kunjungan_id, waktu, profesi, penulis_id, subjective, is_verified) VALUES (?, NOW() - INTERVAL 7 HOUR, 'PERAWAT', ?, 'S uji', 0)", [ctx.kunjungan, ctx.nakes2]);
  const lp = await query("INSERT INTO lampiran (entitas, entitas_id, nama_asli, path, mime, ukuran) VALUES ('uji_ap', 0, 'uji.pdf', ?, 'application/pdf', 1)", [`uji/${T}.pdf`]);
  ids.lampiran.push(lp.insertId);
  await query("INSERT INTO tte_dokumen (jenis, judul, pasien_id, kunjungan_id, lampiran_asli_id, hash_asli, penandatangan_id, status) VALUES ('LAINNYA', 'Uji', ?, ?, ?, ?, ?, 'MENUNGGU')", [
    ctx.pasien.id, ctx.kunjungan, lp.insertId, 'a'.repeat(64), ctx.dokter.id,
  ]);

  diterima.length = 0;
  const jam10 = new Date();
  jam10.setHours(10, 0, 0, 0);
  const r = await PUSH.prosesPush(jam10);
  assert.ok(r.dikirim >= 4, JSON.stringify(r));
  const milik = diterima.filter((d) => d.path === '/kirim/dokter-1');
  const pesan = milik.map((d) => JSON.parse(WP.dekripsiIsi(d.body, { uaPrivate: ctx.browser.priv, auth: ctx.browser.auth }).toString('utf8')));
  const jenis = new Set(pesan.map((p) => p.jenis));
  for (const j of ['KONSUL', 'RRT', 'CPPT', 'TTE']) assert.ok(jenis.has(j), `notifikasi ${j} terkirim (${[...jenis]})`);
  for (const p of pesan) {
    const teks = JSON.stringify(p);
    assert.ok(!teks.includes(ctx.pasien.nama), 'nama pasien tidak ada di notifikasi');
    assert.ok(!teks.includes(String(ctx.pasien.no_rm)), 'No. RM tidak ada di notifikasi');
    assert.ok(p.url.startsWith('/'), 'tautan relatif');
  }
  assert.equal(pesan.find((p) => p.jenis === 'RRT').title, 'AKTIVASI CODE BLUE');
  // Header Web Push (RFC 8030/8291/8292).
  const h = milik[0].headers;
  assert.equal(h['content-encoding'], 'aes128gcm');
  assert.ok(Number(h.ttl) >= 0);
  const m = /^vapid t=([^,]+), k=(.+)$/.exec(h.authorization);
  assert.ok(m, 'header Authorization vapid');
  assert.equal(m[2], ctx.vapid);
  assert.equal(WP.verifikasiTokenVapid(m[1], ctx.vapid).aud, mockBase);

  // Putaran kedua: tidak ada kiriman ulang untuk peristiwa yang sama.
  diterima.length = 0;
  await PUSH.prosesPush(jam10);
  assert.equal(diterima.filter((d) => d.path === '/kirim/dokter-1').length, 0);
  const log = await queryOne("SELECT COUNT(*) AS n FROM integrasi_log WHERE kode = 'WEB_PUSH' AND pengguna_id = ?", [ctx.dokter.id]);
  assert.ok(Number(log.n) >= 4, 'pengiriman tercatat di log integrasi');
  const bocor = await queryOne("SELECT COUNT(*) AS n FROM integrasi_log WHERE kode = 'WEB_PUSH' AND endpoint LIKE '%/kirim/%'");
  assert.equal(Number(bocor.n), 0, 'path endpoint (token langganan) tidak dicatat');
});

test('pasien saya: DPJP + tugas tertunda; penugasan 201/409/404', opts, async () => {
  await persiapan();
  const r = await call('dokter', 'GET', '/aplikasi-petugas/pasien-saya');
  assert.equal(r.status, 200);
  const row = r.json.data.rows.find((x) => x.kunjungan_id === ctx.kunjungan);
  assert.ok(row, 'kunjungan DPJP tampil');
  assert.ok(row.hubungan.includes('DPJP'));
  assert.ok(row.tugas.cppt_verifikasi_saya >= 1);
  assert.ok(row.tugas.konsul_untuk_saya >= 1);
  assert.ok(row.tugas.rrt_aktif >= 1);
  assert.ok(row.tugas.tte_menunggu >= 1);
  assert.ok(row.tugas_total >= 4);
  assert.ok(!r.json.data.rows.some((x) => x.kunjungan_id === ctx.kunjunganSelesai), 'kunjungan selesai tidak tampil');
  assert.equal((await call('dokter', 'GET', '/aplikasi-petugas/pasien-saya?jenis=XX')).status, 422);
  const ri = await call('dokter', 'GET', '/aplikasi-petugas/pasien-saya?jenis=RI');
  assert.ok(!ri.json.data.rows.some((x) => x.kunjungan_id === ctx.kunjungan));

  assert.equal((await call('dokter', 'POST', '/aplikasi-petugas/pasien-saya/penugasan', { kunjungan_id: ctx.kunjungan, peran: 'SALAH' })).status, 422);
  assert.equal((await call('dokter', 'POST', '/aplikasi-petugas/pasien-saya/penugasan', { kunjungan_id: 999999999, peran: 'PPJA' })).status, 404);
  assert.equal((await call('dokter', 'POST', '/aplikasi-petugas/pasien-saya/penugasan', { kunjungan_id: ctx.kunjunganSelesai, peran: 'PPJA' })).status, 409);
  const p = await call('dokter', 'POST', '/aplikasi-petugas/pasien-saya/penugasan', { kunjungan_id: ctx.kunjungan, peran: 'DOKTER_JAGA' });
  assert.equal(p.status, 201, JSON.stringify(p.json));
  assert.equal((await call('dokter', 'POST', '/aplikasi-petugas/pasien-saya/penugasan', { kunjungan_id: ctx.kunjungan, peran: 'PPJA' })).status, 409);
  const h2 = await call('dokter', 'GET', '/aplikasi-petugas/pasien-saya?hubungan=PENUGASAN');
  assert.ok(h2.json.data.rows.find((x) => x.kunjungan_id === ctx.kunjungan).hubungan.includes('PENUGASAN'));
  const cari = await call('dokter', 'GET', `/aplikasi-petugas/pasien-saya/cari?q=UJAP-${T}`);
  assert.equal(cari.status, 200);
  assert.equal(Number(cari.json.data[0].sudah), 1);
  assert.equal((await call('dokter', 'GET', '/aplikasi-petugas/pasien-saya/cari?q=a')).status, 422);
  assert.equal((await call('dokter', 'DELETE', '/aplikasi-petugas/pasien-saya/penugasan/999999999')).status, 404);
  assert.equal((await call('dokter', 'DELETE', `/aplikasi-petugas/pasien-saya/penugasan/${p.json.data.id}`)).status, 200);
});

test('410 dari layanan push → langganan dihapus; logout (sesi dicabut) → langganan dihapus', opts, async () => {
  await persiapan();
  const hilang = peramban('/hilang/dokter-2');
  assert.equal((await call('dokter', 'POST', '/aplikasi-petugas/push/langganan', { endpoint: hilang.endpoint, keys: hilang.keys, vapid_kunci: ctx.vapid })).status, 201);
  const uji = await call('dokter', 'POST', '/aplikasi-petugas/push/uji');
  assert.equal(uji.status, 200, JSON.stringify(uji.json));
  assert.equal(uji.json.data.perangkat, 2);
  assert.equal(uji.json.data.terkirim, 1);
  assert.equal((await call('dokter', 'POST', '/aplikasi-petugas/push/uji')).status, 429);
  const sisa = await query('SELECT endpoint FROM push_langganan WHERE pengguna_id = ?', [ctx.dokter.id]);
  assert.deepEqual(sisa.map((s) => s.endpoint), [ctx.browser.endpoint]);

  // Cabut perangkat ini lewat endpoint (dipanggil frontend sebelum logout).
  const lain = peramban('/kirim/dokter-3');
  await call('dokter', 'POST', '/aplikasi-petugas/push/langganan', { endpoint: lain.endpoint, keys: lain.keys, vapid_kunci: ctx.vapid });
  const c = await call('dokter', 'POST', '/aplikasi-petugas/push/langganan/cabut', { endpoint: lain.endpoint });
  assert.equal(c.json.data.dicabut, 1);
  assert.equal((await call('biasa', 'DELETE', '/aplikasi-petugas/push/langganan/1')).status, 403);

  // Logout di perangkat lain/gagal memanggil API: sesi dicabut → pekerja menghapus langganan.
  await query("UPDATE sesi SET revoked_at = NOW(), revoked_alasan = 'LOGOUT' WHERE keluarga = ?", [ctx.dokter.keluarga]);
  await PUSH.prosesPush();
  const n = await queryOne('SELECT COUNT(*) AS n FROM push_langganan WHERE pengguna_id = ?', [ctx.dokter.id]);
  assert.equal(Number(n.n), 0);
});

after(async () => {
  const hapus = async (sql, p) => {
    try {
      await query(sql, p);
    } catch {
      /* data uji yang masih dirujuk dibiarkan */
    }
  };
  if (dbOk && siap) {
    if (ids.kunjungan.length) {
      for (const t of ['konsul', 'rrt_aktivasi', 'cppt', 'tte_dokumen', 'pasien_saya_penugasan', 'akses_rm_log']) await hapus(`DELETE FROM ${t} WHERE kunjungan_id IN (?)`, [ids.kunjungan]);
      await hapus('DELETE FROM kunjungan WHERE id IN (?)', [ids.kunjungan]);
    }
    if (ids.lampiran.length) await hapus('DELETE FROM lampiran WHERE id IN (?)', [ids.lampiran]);
    if (ids.pengguna.length) {
      await hapus("DELETE FROM integrasi_log WHERE kode = 'WEB_PUSH' AND pengguna_id IN (?)", [ids.pengguna]);
      await hapus('DELETE FROM akses_rm_log WHERE pengguna_id IN (?)', [ids.pengguna]);
      await hapus('DELETE FROM audit_log WHERE pengguna_id IN (?)', [ids.pengguna]);
      await hapus('DELETE FROM sesi WHERE pengguna_id IN (?)', [ids.pengguna]);
      await hapus('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
    }
    if (ids.nakes.length) await hapus('DELETE FROM nakes WHERE id IN (?)', [ids.nakes]);
    if (ids.peran.length) await hapus('DELETE FROM peran WHERE id IN (?)', [ids.peran]);
    // Kembalikan konfigurasi integrasi WEB_PUSH seperti sebelum uji.
    await hapus("DELETE FROM integrasi WHERE kode = 'WEB_PUSH'");
    if (integrasiAwal) {
      await hapus('INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia, updated_by) VALUES (?, ?, ?, ?, ?, ?)', [
        'WEB_PUSH', integrasiAwal.aktif, integrasiAwal.mode, JSON.stringify(integrasiAwal.konfigurasi ?? {}), integrasiAwal.rahasia, integrasiAwal.updated_by,
      ]);
    }
    invalidate?.('WEB_PUSH');
  }
  server?.close();
  mock?.close();
  await pool.end();
});
