/**
 * Uji GRUP RS / MULTI-RS FEDERASI (N3-04) — DUA app dalam SATU proses:
 *   HUB     = app di thread utama, database DB_NAME (mis. simrs_uji)
 *   ANGGOTA = app di worker_thread dengan database terpisah (GRUP_DB_ANGGOTA, bawaan `${DB_NAME}_grup`,
 *             mis. simrs_uji_grup — buat dari `npm run db:migrate && npm run db:seed` dengan DB_NAME tsb.)
 * Keduanya berbicara lewat HTTP sungguhan (M2M bertanda tangan HMAC).
 *
 * Cakupan: registrasi & aktivasi dua arah, keamanan M2M (tanpa tanda tangan, tanda salah, replay, waktu
 * basi, kunci anggota lain, anggota tidak bisa membaca data anggota lain), tarik KPI + dashboard (rupiah
 * tersembunyi tanpa laporan.keuangan; anggota memutuskan berbagi keuangan), master bersama (pratinjau,
 * terima/tolak per item, daftar putih field, pengaman versi, izin lokal), rujukan grup (terima/tolak/batal,
 * minimisasi data), SSO (nonaktif bawaan, pemetaan peran lokal, sekali pakai, wajib 2FA, cabut pemetaan),
 * rotasi kunci, cabut akses.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/grup-rs.test.js
 * Dilewati bila DB_PORT=3306 atau salah satu database uji tidak terjangkau / belum dimigrasi (755–759).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import mysql from 'mysql2/promise';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { headerTanda } = await import('../src/modules/grup-rs/m2m.js');
const { formatDate } = await import('../src/utils/date.js');

const DB_ANGGOTA = process.env.GRUP_DB_ANGGOTA || `${env.DB_NAME}_grup`;
let dbOk = Number(env.DB_PORT) !== 3306 && DB_ANGGOTA !== env.DB_NAME;
let poolB = null;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM grup_rs_konfigurasi LIMIT 1');
    poolB = mysql.createPool({ host: env.DB_HOST, port: env.DB_PORT, user: env.DB_USER, password: env.DB_PASSWORD, database: DB_ANGGOTA, dateStrings: true, decimalNumbers: true, connectionLimit: 4 });
    await poolB.query('SELECT 1 FROM grup_rs_konfigurasi LIMIT 1');
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : `DB uji hub (${env.DB_NAME}) & anggota (${DB_ANGGOTA}) bermigrasi 755–759 di port selain 3306 tidak tersedia` };

const qB = async (sql, p = []) => (await poolB.query(sql, p))[0];
const qB1 = async (sql, p = []) => (await qB(sql, p))[0] ?? null;

const T = Date.now().toString(36).slice(-5).toUpperCase();
const KODE_HUB = `UH${T}`;
const KODE_A = `UA${T}`;
const KODE_B = `UB${T}`;
const ids = { hubPengguna: [], hubPeran: [], hubBarang: [], hubPaket: [], hubAnggota: [], hubPasien: [], agtPasien: [], agtBarang: [], agtRujukan: [], hubRujukan: [] };
const ctx = {};
let siap = null;
let serverHub;
let worker;
let konfAwalHub;
let konfAwalAgt;

function jar() {
  const c = new Map();
  return {
    set(res) {
      for (const h of res.headers.getSetCookie?.() ?? []) {
        const [kv] = h.split(';');
        const i = kv.indexOf('=');
        if (kv.slice(i + 1) === '' || /Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(h)) c.delete(kv.slice(0, i));
        else c.set(kv.slice(0, i), kv.slice(i + 1));
      }
    },
    get: () => [...c].map(([k, v]) => `${k}=${v}`).join('; '),
  };
}
const cookieJwt = (u) => `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;

async function call(base, cookie, method, p, body, headers = {}) {
  const c = typeof cookie === 'string' ? cookie : cookie?.get?.() ?? '';
  const res = await fetch(base + p, { method, headers: { 'X-Requested-With': 'simrs', 'Content-Type': 'application/json', Cookie: c, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (cookie && typeof cookie === 'object') cookie.set(res);
  return { status: res.status, json: await res.json().catch(() => null) };
}
const H = (...a) => call(ctx.hub, ...a);
const A = (...a) => call(ctx.agt, ...a);

/** Panggilan M2M mentah dengan kunci tertentu (untuk uji keamanan). */
async function m2m(base, kunci, method, p, body, { waktu, nonce, ubahTanda = false } = {}) {
  const full = `/grup-rs/m2m${p}`;
  const h = headerTanda({ kunci, method, path: full, body, ...(waktu ? { waktu } : {}), ...(nonce ? { nonce } : {}) });
  if (ubahTanda) h['X-Grup-Tanda'] = h['X-Grup-Tanda'].replace(/^./, (c) => (c === 'a' ? 'b' : 'a'));
  const res = await fetch(base + full, { method, headers: { ...h, 'Content-Type': 'application/json', 'X-Requested-With': 'simrs' }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
  return { status: res.status, json: await res.json().catch(() => null), headers: h };
}
const uraiPaket = (s) => JSON.parse(Buffer.from(s.slice('SIMRSGRUP1.'.length), 'base64url').toString('utf8'));

async function mulaiAnggota() {
  const appUrl = pathToFileURL(path.resolve('src/app.js')).href;
  const kode = `
    const { parentPort, workerData } = require('node:worker_threads');
    (async () => {
      const { createApp } = await import(workerData.appUrl);
      const server = createApp().listen(0, '127.0.0.1', () => parentPort.postMessage({ port: server.address().port }));
      parentPort.on('message', async (m) => {
        if (m !== 'stop') return;
        server.close();
        try { (await import(workerData.poolUrl)).pool.end(); } catch {}
        try { await (await import(workerData.pekerjaUrl)).tutupPekerja(); } catch {}
        parentPort.postMessage({ stop: true });
      });
    })().catch((e) => parentPort.postMessage({ galat: e.message }));`;
  worker = new Worker(kode, {
    eval: true,
    env: { ...process.env, NODE_ENV: 'test', DB_NAME: DB_ANGGOTA },
    workerData: { appUrl, poolUrl: pathToFileURL(path.resolve('src/db/pool.js')).href, pekerjaUrl: pathToFileURL(path.resolve('src/core/pekerja.js')).href },
  });
  const port = await new Promise((resolve, reject) => {
    worker.once('message', (m) => (m.port ? resolve(m.port) : reject(new Error(m.galat ?? 'worker gagal'))));
    worker.once('error', reject);
  });
  return `http://127.0.0.1:${port}/api/v1`;
}

function persiapan() {
  siap ??= (async () => {
    konfAwalHub = await queryOne('SELECT * FROM grup_rs_konfigurasi WHERE id = 1');
    konfAwalAgt = await qB1('SELECT * FROM grup_rs_konfigurasi WHERE id = 1');
    // Awal bersih: hub belum berperan; anggota NONAKTIF.
    await query("UPDATE grup_rs_konfigurasi SET peran = 'NONAKTIF', status = 'NONAKTIF', kode_rs = NULL WHERE id = 1");
    await qB("UPDATE grup_rs_konfigurasi SET peran = 'NONAKTIF', status = 'NONAKTIF', kode_rs = NULL, rahasia = NULL, sso_aktif = 0, bagikan_keuangan = 0 WHERE id = 1");

    const { createApp } = await import('../src/app.js');
    serverHub = createApp().listen(0, '127.0.0.1');
    await new Promise((r) => serverHub.once('listening', r));
    ctx.hub = `http://127.0.0.1:${serverHub.address().port}/api/v1`;
    ctx.agt = await mulaiAnggota();

    const adminH = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
    const adminA = await qB1("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
    ctx.cH = cookieJwt(adminH);
    ctx.cA = cookieJwt(adminA);
    // Pengguna terbatas di hub: hanya dashboard tanpa laporan.keuangan.
    const peran = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, ?)', [`UJGR_${T}`, `Uji grup ${T}`, JSON.stringify(['grup_rs.lihat', 'grup_rs.master'])]);
    ids.hubPeran.push(peran.insertId);
    const u = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, 'x', ?)", [`ujgr.${T}`.toLowerCase(), 'Uji Grup Terbatas', peran.insertId]);
    ids.hubPengguna.push(u.insertId);
    ctx.cTerbatas = cookieJwt({ id: u.insertId, token_versi: 0 });
    // Pengguna anggota: grup_rs.master TANPA master.kelola.
    const pB = await poolB.query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, ?)', [`UJGR_${T}`, `Uji grup ${T}`, JSON.stringify(['grup_rs.master'])]);
    const uB = await poolB.query("INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, 'x', ?)", [`ujgr.${T}`.toLowerCase(), 'Uji Grup Terbatas', pB[0].insertId]);
    ctx.agtPeranTerbatas = pB[0].insertId;
    ctx.agtPenggunaTerbatas = uB[0].insertId;
    ctx.cATerbatas = cookieJwt({ id: uB[0].insertId, token_versi: 0 });
  })();
  return siap;
}

// =============================================================================
test('Registrasi hub & anggota, aktivasi dua arah, validasi & izin', opts, async () => {
  await persiapan();
  assert.equal((await H(ctx.cTerbatas, 'PUT', '/grup-rs/konfigurasi/hub', { kode_rs: KODE_HUB, nama_rs: 'Hub Uji', url_api: ctx.hub })).status, 403);
  const salah = await H(ctx.cH, 'PUT', '/grup-rs/konfigurasi/hub', { kode_rs: 'x', nama_rs: '', url_api: 'bukan-url' });
  assert.equal(salah.status, 422);
  assert.ok(salah.json.error.details.kode_rs && salah.json.error.details.url_api);
  const h = await H(ctx.cH, 'PUT', '/grup-rs/konfigurasi/hub', { kode_rs: KODE_HUB, nama_rs: `RS Hub Uji ${T}`, url_api: ctx.hub, ikut_layanan: true });
  assert.equal(h.status, 200, JSON.stringify(h.json));
  assert.equal(h.json.data.peran, 'HUB');

  const tambah = (b) => H(ctx.cH, 'POST', '/grup-rs/anggota', b);
  assert.equal((await tambah({ kode: KODE_HUB, nama: 'Sama dengan hub', url_api: ctx.agt })).status, 422);
  assert.equal((await tambah({ kode: KODE_A, nama: 'RS', url_api: 'ftp://x' })).status, 422);
  const a = await tambah({ kode: KODE_A, nama: `RS Anggota A ${T}`, url_api: ctx.agt, url_web: 'http://localhost:3000', izin_keuangan: true });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  ids.hubAnggota.push(a.json.data.anggota.id);
  ctx.anggotaId = a.json.data.anggota.id;
  ctx.paket = a.json.data.paket_aktivasi;
  assert.ok(!('rahasia' in a.json.data.anggota), 'rahasia tidak pernah dikirim di objek anggota');
  assert.equal((await tambah({ kode: KODE_A, nama: 'Dup', url_api: ctx.agt })).status, 409);
  // Anggota B fiktif (tidak pernah diaktivasi) — untuk uji isolasi antar-anggota.
  const b = await tambah({ kode: KODE_B, nama: `RS Anggota B ${T}`, url_api: 'http://127.0.0.1:9/api/v1' });
  ids.hubAnggota.push(b.json.data.anggota.id);
  ctx.paketB = b.json.data.paket_aktivasi;

  const rusak = await A(ctx.cA, 'POST', '/grup-rs/konfigurasi/aktivasi', { paket_aktivasi: 'SIMRSGRUP1.bukan-paket-yang-sah' });
  assert.equal(rusak.status, 422);
  const akt = await A(ctx.cA, 'POST', '/grup-rs/konfigurasi/aktivasi', { paket_aktivasi: ctx.paket });
  assert.equal(akt.status, 200, JSON.stringify(akt.json));
  assert.equal(akt.json.data.status, 'AKTIF');
  const konf = await A(ctx.cA, 'GET', '/grup-rs/konfigurasi');
  assert.equal(konf.json.data.peran, 'ANGGOTA');
  assert.equal(konf.json.data.kode_rs, KODE_A);
  assert.ok(!JSON.stringify(konf.json).includes(uraiPaket(ctx.paket).kunci.hub.secret), 'rahasia tidak dikirim ke browser');
  const agtHub = await queryOne('SELECT status, aktivasi_at FROM grup_anggota WHERE id = ?', [ctx.anggotaId]);
  assert.equal(agtHub.status, 'AKTIF');
  const uji = await H(ctx.cH, 'POST', `/grup-rs/anggota/${ctx.anggotaId}/uji`, {});
  assert.equal(uji.status, 200);
  assert.equal(uji.json.data.anggota.kode, KODE_A);
  // Aktivasi ulang saat sudah AKTIF → 409.
  assert.equal((await A(ctx.cA, 'POST', '/grup-rs/konfigurasi/aktivasi', { paket_aktivasi: ctx.paket })).status, 409);
});

test('Keamanan M2M: tanda tangan, replay, waktu, isolasi antar-anggota, audit log', opts, async () => {
  await persiapan();
  const p = uraiPaket(ctx.paket);
  const pB = uraiPaket(ctx.paketB);
  const r = await fetch(`${ctx.hub}/grup-rs/m2m/hub/direktori`);
  assert.equal(r.status, 401, 'tanpa tanda tangan');
  assert.equal((await m2m(ctx.hub, p.kunci.anggota, 'GET', '/hub/direktori', undefined, { ubahTanda: true })).status, 401, 'tanda tangan salah');
  assert.equal((await m2m(ctx.hub, { id: p.kunci.anggota.id, secret: 'rahasia-palsu-yang-panjangnya-cukup-untuk-uji' }, 'GET', '/hub/direktori')).status, 401, 'rahasia salah');
  assert.equal((await m2m(ctx.hub, p.kunci.anggota, 'GET', '/hub/direktori', undefined, { waktu: Math.floor(Date.now() / 1000) - 3600 })).status, 401, 'waktu basi');
  const ok1 = await m2m(ctx.hub, p.kunci.anggota, 'GET', '/hub/direktori');
  assert.equal(ok1.status, 200, JSON.stringify(ok1.json));
  // Direktori hanya kode & nama (tidak ada URL/kunci/data anggota lain); anggota sendiri & yang belum aktif tidak tercantum.
  for (const d of ok1.json.data) assert.deepEqual(Object.keys(d).sort(), ['kode', 'nama']);
  assert.ok(!ok1.json.data.some((d) => d.kode === KODE_A || d.kode === KODE_B));
  // Replay: nonce + tanda yang sama ditolak.
  const nonce = 'a'.repeat(32);
  const waktu = Math.floor(Date.now() / 1000);
  assert.equal((await m2m(ctx.hub, p.kunci.anggota, 'GET', '/hub/direktori', undefined, { nonce, waktu })).status, 200);
  assert.equal((await m2m(ctx.hub, p.kunci.anggota, 'GET', '/hub/direktori', undefined, { nonce, waktu })).status, 401, 'replay');
  // Kunci HUB tidak bisa dipakai di endpoint hub; kunci anggota B (belum aktif) ditolak.
  assert.equal((await m2m(ctx.hub, p.kunci.hub, 'GET', '/hub/direktori')).status, 401);
  assert.equal((await m2m(ctx.hub, pB.kunci.anggota, 'GET', '/hub/direktori')).status, 401);
  // Kunci anggota tidak bisa memanggil endpoint ANGGOTA lain (KPI) — hanya kunci hub.
  assert.equal((await m2m(ctx.agt, p.kunci.anggota, 'GET', '/anggota/kpi?periode=2026-01')).status, 401);
  // Body diubah setelah ditandatangani → ditolak.
  const full = '/grup-rs/m2m/hub/putus';
  const h = headerTanda({ kunci: p.kunci.anggota, method: 'POST', path: full, body: { alasan: 'asli' } });
  const tamper = await fetch(ctx.hub + full, { method: 'POST', headers: { ...h, 'Content-Type': 'application/json', 'X-Requested-With': 'simrs' }, body: JSON.stringify({ alasan: 'diubah penyerang' }) });
  assert.equal(tamper.status, 401);
  assert.equal((await queryOne('SELECT status FROM grup_anggota WHERE id = ?', [ctx.anggotaId])).status, 'AKTIF');
  // Validasi skema M2M (strict): field asing ditolak 422.
  assert.equal((await m2m(ctx.hub, p.kunci.anggota, 'POST', '/hub/rujukan/status', { uid: '00000000-0000-4000-8000-000000000000', status: 'DITERIMA', alasan: null, sisipan: 1 })).status, 422);
  // Rute rujukan milik hub ↔ anggota B: anggota A tidak boleh menjawab/membatalkan.
  const uidB = crypto.randomUUID();
  await query("INSERT INTO grup_rujukan_rute (uid, asal_kode, tujuan_kode) VALUES (?, ?, ?)", [uidB, KODE_HUB, KODE_B]);
  assert.equal((await m2m(ctx.hub, p.kunci.anggota, 'POST', '/hub/rujukan/status', { uid: uidB, status: 'DITERIMA', alasan: null })).status, 403);
  assert.equal((await m2m(ctx.hub, p.kunci.anggota, 'POST', '/hub/rujukan/status', { uid: uidB, status: 'BATAL', alasan: 'x' })).status, 403);
  await query('DELETE FROM grup_rujukan_rute WHERE uid = ?', [uidB]);
  // Setiap panggilan M2M tercatat (termasuk yang ditolak) — tanpa body.
  const log = await query("SELECT status_http, kode_galat FROM grup_m2m_log WHERE arah = 'MASUK' AND kunci_id = ? ORDER BY id DESC LIMIT 20", [p.kunci.anggota.id]);
  assert.ok(log.some((l) => l.status_http === 401 && l.kode_galat === 'REPLAY'));
  assert.ok(log.some((l) => l.status_http === 200));
  const logApi = await H(ctx.cH, 'GET', `/grup-rs/log-m2m?mitra=${KODE_A}&limit=5`);
  assert.equal(logApi.status, 200);
  assert.equal((await H(ctx.cTerbatas, 'GET', '/grup-rs/log-m2m')).status, 403);
});

test('KPI: tarik agregat anggota, dashboard & drill-down, rupiah sesuai izin & keputusan anggota', opts, async () => {
  await persiapan();
  const periode = formatDate().slice(0, 7);
  // Anggota BELUM mengizinkan keuangan → walau hub minta, keuangan null.
  const t1 = await H(ctx.cH, 'POST', '/grup-rs/kpi/tarik', { anggota_id: ctx.anggotaId });
  assert.equal(t1.status, 200, JSON.stringify(t1.json));
  assert.equal(t1.json.data.gagal, 0, JSON.stringify(t1.json.data));
  let snap = await queryOne('SELECT data FROM grup_kpi_snapshot WHERE rs_kode = ? AND periode = ?', [KODE_A, periode]);
  assert.equal(snap.data.keuangan, null);
  // Agregat saja: tidak ada field identitas pasien di potret.
  const teks = JSON.stringify(snap.data);
  for (const terlarang of ['pasien_id', 'no_rm', 'nik', 'nama_pasien', 'alamat']) assert.ok(!teks.includes(`"${terlarang}"`), terlarang);
  assert.deepEqual(Object.keys(snap.data).sort(), ['dari', 'data_mart_dihitung_at', 'dihitung_at', 'keuangan', 'klaim', 'kunjungan', 'mutu', 'periode', 'rawat_inap', 'sampai', 'satusehat', 'versi']);

  assert.equal((await A(ctx.cA, 'PATCH', '/grup-rs/konfigurasi/opsi', { bagikan_keuangan: true })).status, 200);
  const t2 = await H(ctx.cH, 'POST', '/grup-rs/kpi/tarik', {});
  assert.equal(t2.status, 200);
  assert.ok(t2.json.data.hasil.some((x) => x.kode === KODE_HUB && x.ok), 'hub ikut layanan dihitung');
  snap = await queryOne('SELECT data FROM grup_kpi_snapshot WHERE rs_kode = ? AND periode = ?', [KODE_A, periode]);
  assert.ok(snap.data.keuangan && typeof snap.data.keuangan.pendapatan === 'number');

  const dAdmin = await H(ctx.cH, 'GET', `/grup-rs/dashboard?periode=${periode}`);
  assert.equal(dAdmin.status, 200);
  const rsA = dAdmin.json.data.rs.find((r) => r.kode === KODE_A);
  assert.ok(rsA.data && rsA.data.keuangan, 'admin (laporan.keuangan) melihat rupiah');
  assert.equal(rsA.basi, false);
  assert.ok(dAdmin.json.data.rs.some((r) => r.kode === KODE_HUB && r.sumber === 'HUB'));
  assert.ok(dAdmin.json.data.total.jumlah_rs >= 2);
  const dTerbatas = await H(ctx.cTerbatas, 'GET', `/grup-rs/dashboard?periode=${periode}`);
  assert.equal(dTerbatas.status, 200);
  const rsA2 = dTerbatas.json.data.rs.find((r) => r.kode === KODE_A);
  assert.equal(rsA2.data.keuangan, null, 'tanpa laporan.keuangan → rupiah disembunyikan');
  assert.equal(rsA2.data.klaim.nilai, null);
  assert.equal(dTerbatas.json.data.total.keuangan, null);
  const dd = await H(ctx.cH, 'GET', `/grup-rs/dashboard/rs/${KODE_A}?bulan=3`);
  assert.equal(dd.status, 200);
  assert.ok(dd.json.data.riwayat.length >= 1);
  assert.equal((await H(ctx.cH, 'GET', '/grup-rs/dashboard/rs/TIDAKADA')).status, 404);
  // Backfill beberapa bulan hanya untuk pengelola.
  assert.equal((await H(ctx.cTerbatas, 'POST', '/grup-rs/kpi/tarik', { bulan_mundur: 2 })).status, 403);
  assert.equal((await H(ctx.cH, 'POST', '/grup-rs/kpi/tarik', { periode: '2999-01' })).status, 400);
  // M2M KPI: periode tidak valid → 422.
  const p = uraiPaket(ctx.paket);
  assert.equal((await m2m(ctx.agt, p.kunci.hub, 'GET', '/anggota/kpi?periode=2026-13')).status, 422);
});

test('Master bersama: pratinjau perbedaan, terima/tolak per item, daftar putih, versi, izin lokal', opts, async () => {
  await persiapan();
  const kodeBaru = `GB${T}`;
  const kodeAda = `GA${T}`;
  // Barang di hub; kodeAda juga ada di anggota dengan harga & nama lokal.
  for (const [kode, nama] of [[kodeBaru, `Heparin ${T}`], [kodeAda, `Kalium Klorida ${T}`]]) {
    const r = await query("INSERT INTO barang (kode, nama, jenis, satuan, golongan, high_alert, lasa, nama_tallman, harga_jual) VALUES (?, ?, 'OBAT', 'VIAL', 'KERAS', 1, 1, ?, 99999)", [kode, nama, nama.toUpperCase()]);
    ids.hubBarang.push(r.insertId);
  }
  await query("INSERT INTO formularium_rs (barang_id, status, restriksi_indikasi) VALUES (?, 'RESTRIKSI', 'Hanya ICU')", [ids.hubBarang[1]]);
  const lokal = await poolB.query("INSERT INTO barang (kode, nama, jenis, satuan, golongan, high_alert, harga_jual) VALUES (?, 'KCl LOKAL', 'OBAT', 'AMP', 'KERAS', 0, 12345)", [kodeAda]);
  ids.agtBarang.push(lokal[0].insertId);

  assert.equal((await H(ctx.cH, 'POST', '/grup-rs/master/paket', { jenis: 'OBAT', judul: 'x', kunci: [] })).status, 422);
  const pk = await H(ctx.cH, 'POST', '/grup-rs/master/paket', { jenis: 'OBAT', judul: `Paket uji ${T}`, kunci: [kodeBaru, kodeAda], opsi: { sertakan_formularium: true } });
  assert.equal(pk.status, 201, JSON.stringify(pk.json));
  ids.hubPaket.push(pk.json.data.id);
  assert.equal(pk.json.data.status, 'DRAFT');
  assert.ok(pk.json.data.items.every((i) => !('harga_jual' in i) && !('harga_beli' in i)), 'harga tidak ikut paket');
  const tb = await H(ctx.cH, 'POST', `/grup-rs/master/paket/${pk.json.data.id}/terbit`, {});
  assert.equal(tb.status, 200, JSON.stringify(tb.json));
  assert.equal(tb.json.data.terkirim, 1);
  assert.equal((await H(ctx.cH, 'POST', `/grup-rs/master/paket/${pk.json.data.id}/terbit`, {})).status, 409);
  assert.equal((await H(ctx.cH, 'DELETE', `/grup-rs/master/paket/${pk.json.data.id}`)).status, 409);

  const masuk = await qB1('SELECT id FROM grup_master_masuk WHERE uid = ?', [pk.json.data.uid]);
  ctx.masuk1 = masuk.id;
  const det = await A(ctx.cA, 'GET', `/grup-rs/master/masuk/${masuk.id}`);
  assert.equal(det.status, 200);
  const iBaru = det.json.data.items.find((i) => i.kunci === kodeBaru);
  const iAda = det.json.data.items.find((i) => i.kunci === kodeAda);
  assert.equal(iBaru.aksi, 'BARU');
  assert.equal(iAda.aksi, 'UBAH');
  assert.ok(iAda.beda.some((b) => b.field === 'high_alert' && b.lokal === 0 && b.grup === 1));
  assert.ok(iAda.beda.some((b) => b.field === 'formularium.status'));
  // Tanpa keputusan, data lokal tidak berubah.
  assert.equal((await qB1('SELECT nama FROM barang WHERE kode = ?', [kodeAda])).nama, 'KCl LOKAL');
  // Izin lokal: grup_rs.master tanpa master.kelola → 403.
  assert.equal((await A(ctx.cATerbatas, 'POST', `/grup-rs/master/masuk/${masuk.id}/keputusan`, { items: [{ kunci: kodeAda, keputusan: 'TERIMA' }] })).status, 403);
  assert.equal((await A(ctx.cA, 'POST', `/grup-rs/master/masuk/${masuk.id}/keputusan`, { items: [{ kunci: kodeBaru, keputusan: 'TOLAK' }] })).status, 422);
  const kp = await A(ctx.cA, 'POST', `/grup-rs/master/masuk/${masuk.id}/keputusan`, { items: [{ kunci: kodeAda, keputusan: 'TERIMA' }, { kunci: kodeBaru, keputusan: 'TOLAK', alasan: 'Belum dibutuhkan' }] });
  assert.equal(kp.status, 200, JSON.stringify(kp.json));
  assert.deepEqual(kp.json.data.ringkas, { TAMBAH: 0, UBAH: 1, SAMA: 0, TOLAK: 1 });
  assert.equal(kp.json.data.laporan_terkirim, true);
  const setelah = await qB1('SELECT b.nama, b.high_alert, b.lasa, b.harga_jual, f.status AS f_status FROM barang b LEFT JOIN formularium_rs f ON f.barang_id = b.id WHERE b.kode = ?', [kodeAda]);
  assert.equal(setelah.nama, `Kalium Klorida ${T}`);
  assert.equal(setelah.high_alert, 1);
  assert.equal(setelah.lasa, 1);
  assert.equal(Number(setelah.harga_jual), 12345, 'harga lokal TIDAK ditimpa');
  assert.equal(setelah.f_status, 'RESTRIKSI');
  assert.equal(await qB1('SELECT id FROM barang WHERE kode = ?', [kodeBaru]), null, 'item ditolak tidak dibuat');
  const log = await qB('SELECT aksi, sebelum FROM grup_master_sinkron_log WHERE masuk_id = ? ORDER BY id', [masuk.id]);
  assert.deepEqual(log.map((l) => l.aksi).sort(), ['TOLAK', 'UBAH']);
  assert.equal(log.find((l) => l.aksi === 'UBAH').sebelum.nama, 'KCl LOKAL');
  assert.equal((await A(ctx.cA, 'POST', `/grup-rs/master/masuk/${masuk.id}/keputusan`, { items: [{ kunci: kodeAda, keputusan: 'TERIMA' }] })).status, 409);
  const dist = await queryOne('SELECT laporan FROM grup_master_distribusi WHERE paket_id = ?', [pk.json.data.id]);
  assert.equal(dist.laporan.diterapkan, 1);
  assert.equal(dist.laporan.ditolak, 1);
  assert.equal(dist.laporan.menunggu, 0);

  // Pengaman versi: v(n+1) diterapkan, lalu paket v(n) yang lebih lama untuk item sama ditolak.
  const lama = await H(ctx.cH, 'POST', '/grup-rs/master/paket', { jenis: 'OBAT', judul: `Lama ${T}`, kunci: [kodeBaru] });
  ids.hubPaket.push(lama.json.data.id);
  await H(ctx.cH, 'POST', `/grup-rs/master/paket/${lama.json.data.id}/terbit`, {});
  await query('UPDATE barang SET nama = ? WHERE id = ?', [`Heparin baru ${T}`, ids.hubBarang[0]]);
  const baru = await H(ctx.cH, 'POST', '/grup-rs/master/paket', { jenis: 'OBAT', judul: `Baru ${T}`, kunci: [kodeBaru] });
  ids.hubPaket.push(baru.json.data.id);
  await H(ctx.cH, 'POST', `/grup-rs/master/paket/${baru.json.data.id}/terbit`, {});
  const mLama = await qB1('SELECT id FROM grup_master_masuk WHERE uid = ?', [lama.json.data.uid]);
  const mBaru = await qB1('SELECT id FROM grup_master_masuk WHERE uid = ?', [baru.json.data.uid]);
  const kb = await A(ctx.cA, 'POST', `/grup-rs/master/masuk/${mBaru.id}/keputusan`, { items: [{ kunci: kodeBaru, keputusan: 'TERIMA' }] });
  assert.equal(kb.status, 200, JSON.stringify(kb.json));
  assert.deepEqual(kb.json.data.ringkas.TAMBAH, 1);
  ids.agtBarang.push((await qB1('SELECT id FROM barang WHERE kode = ?', [kodeBaru])).id);
  const pratinjauLama = await A(ctx.cA, 'GET', `/grup-rs/master/masuk/${mLama.id}`);
  assert.equal(pratinjauLama.json.data.items[0].aksi, 'GALAT');
  const kl = await A(ctx.cA, 'POST', `/grup-rs/master/masuk/${mLama.id}/keputusan`, { items: [{ kunci: kodeBaru, keputusan: 'TERIMA' }] });
  assert.equal(kl.status, 409);
  assert.equal((await qB1('SELECT nama FROM barang WHERE kode = ?', [kodeBaru])).nama, `Heparin baru ${T}`);

  // Paket tidak valid dari "hub" (M2M) ditolak skema.
  const p = uraiPaket(ctx.paket);
  const buruk = await m2m(ctx.agt, p.kunci.hub, 'POST', '/anggota/master/paket', { uid: crypto.randomUUID(), jenis: 'OBAT', versi: 99, judul: 'x', catatan: null, opsi: {}, items: [{ kode: 'X', nama: 'X', harga_jual: 1 }] });
  assert.equal(buruk.status, 422);
  // Pengguna terbatas hub tidak boleh menerbitkan? (punya grup_rs.master → boleh menyusun) — tapi tidak boleh registrasi anggota.
  assert.equal((await H(ctx.cTerbatas, 'GET', '/grup-rs/anggota')).status, 403);
});

test('Rujukan grup: kirim, terima/tolak/batal lewat hub, minimisasi data, akses', opts, async () => {
  await persiapan();
  const nik = `3171${String(Date.now()).slice(-12)}`;
  const pas = await poolB.query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, nik, alamat, no_hp) VALUES (?, ?, 'L', '1985-02-03', ?, 'Jl. Rahasia No. 9', '081299990000')", [`8${String(Date.now()).slice(-7)}`, `PASIEN GRUP ${T}`, nik]);
  ids.agtPasien.push(pas[0].insertId);
  const buatRujukan = async (teks) => {
    const r = await A(ctx.cA, 'POST', '/rujukan', { arah: 'KELUAR', pasien_id: pas[0].insertId, faskes_nama: 'RS Hub', ringkasan_klinis: teks, diagnosa_teks: 'Uji rujukan grup' });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    ids.agtRujukan.push(r.json.data.id);
    return r.json.data.id;
  };
  const r1 = await buatRujukan('Butuh bedah saraf');
  const r2 = await buatRujukan('Butuh hemodialisa');
  const r3 = await buatRujukan('Dibatalkan');

  const dir = await A(ctx.cA, 'GET', '/grup-rs/rujukan/direktori');
  assert.equal(dir.status, 200);
  assert.deepEqual(dir.json.data.map((d) => d.kode), [KODE_HUB]);
  assert.equal((await A(ctx.cA, 'POST', '/grup-rs/rujukan/kirim', { rujukan_id: r1, tujuan_kode: KODE_B })).status, 422, 'anggota B belum aktif');
  const kirim = async (rid) => {
    const r = await A(ctx.cA, 'POST', '/grup-rs/rujukan/kirim', { rujukan_id: rid, tujuan_kode: KODE_HUB });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    assert.equal(r.json.data.terkirim, true);
    return r.json.data.id;
  };
  const g1 = await kirim(r1);
  const g2 = await kirim(r2);
  const g3 = await kirim(r3);
  assert.equal((await A(ctx.cA, 'POST', '/grup-rs/rujukan/kirim', { rujukan_id: r1, tujuan_kode: KODE_HUB })).status, 409);

  const uid = async (gid) => (await qB1('SELECT uid FROM grup_rujukan WHERE id = ?', [gid])).uid;
  const masukHub = async (gid) => queryOne("SELECT * FROM grup_rujukan WHERE uid = ? AND arah = 'MASUK'", [await uid(gid)]);
  const m1 = await masukHub(g1);
  ids.hubRujukan.push(m1.id, (await masukHub(g2)).id, (await masukHub(g3)).id);
  // Minimisasi: tanpa alamat, telepon, No. RM asal; NIK dibawa untuk pencocokan.
  assert.deepEqual(Object.keys(m1.payload.pasien).sort(), ['jenis_kelamin', 'nama', 'nik', 'no_bpjs', 'tanggal_lahir']);
  assert.ok(!JSON.stringify(m1.payload).includes('Rahasia No. 9') && !JSON.stringify(m1.payload).includes('081299990000'));
  // Hub (relai) tidak menyimpan isi rujukan di tabel rute.
  const rute = await queryOne('SELECT * FROM grup_rujukan_rute WHERE uid = ?', [m1.uid]);
  assert.deepEqual(Object.keys(rute).sort(), ['asal_kode', 'created_at', 'status', 'tujuan_kode', 'uid', 'updated_at']);

  const pasienHub = await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, nik) VALUES (?, ?, 'L', '1985-02-03', ?)", [`7${String(Date.now()).slice(-7)}`, `PASIEN GRUP ${T}`, nik]);
  ids.hubPasien.push(pasienHub.insertId);
  const kand = await H(ctx.cH, 'GET', `/grup-rs/rujukan/${m1.id}/kandidat-pasien`);
  assert.equal(kand.status, 200);
  assert.ok(kand.json.data.some((k) => k.id === pasienHub.insertId && Number(k.cocok_nik) === 1));
  assert.equal((await H(ctx.cTerbatas, 'GET', '/grup-rs/rujukan')).status, 403);
  const ter = await H(ctx.cH, 'POST', `/grup-rs/rujukan/${m1.id}/terima`, { pasien_id: pasienHub.insertId });
  assert.equal(ter.status, 200, JSON.stringify(ter.json));
  assert.equal(ter.json.data.terkirim, true);
  ids.hubRujukanLokal = [ter.json.data.rujukan_id];
  const rMasukHub = await queryOne('SELECT arah, status, faskes_kode, pasien_id FROM rujukan WHERE id = ?', [ter.json.data.rujukan_id]);
  assert.deepEqual(rMasukHub, { arah: 'MASUK', status: 'DITERIMA', faskes_kode: KODE_A, pasien_id: pasienHub.insertId });
  assert.equal((await H(ctx.cH, 'POST', `/grup-rs/rujukan/${m1.id}/terima`, { pasien_id: pasienHub.insertId })).status, 409);
  // Asal (anggota) ikut terbarui: grup KELUAR & rujukan lokal → DITERIMA.
  assert.equal((await qB1('SELECT status FROM grup_rujukan WHERE id = ?', [g1])).status, 'DITERIMA');
  assert.equal((await qB1('SELECT status FROM rujukan WHERE id = ?', [r1])).status, 'DITERIMA');

  const m2 = await masukHub(g2);
  assert.equal((await H(ctx.cH, 'POST', `/grup-rs/rujukan/${m2.id}/tolak`, {})).status, 422);
  assert.equal((await H(ctx.cH, 'POST', `/grup-rs/rujukan/${m2.id}/tolak`, { alasan: 'Tempat tidur penuh' })).status, 200);
  assert.equal((await qB1('SELECT status FROM grup_rujukan WHERE id = ?', [g2])).status, 'DITOLAK');
  const lok2 = await qB1('SELECT status, alasan_status FROM rujukan WHERE id = ?', [r2]);
  assert.equal(lok2.status, 'DITOLAK');
  assert.match(lok2.alasan_status, /Tempat tidur penuh/);

  // Asal membatalkan sebelum diputuskan → tujuan BATAL.
  const bt = await A(ctx.cA, 'POST', `/grup-rs/rujukan/${g3}/batal`, { alasan: 'Pasien memilih RS lain' });
  assert.equal(bt.status, 200, JSON.stringify(bt.json));
  assert.equal((await masukHub(g3)).status, 'BATAL');
  assert.equal((await A(ctx.cA, 'POST', `/grup-rs/rujukan/${g1}/batal`, { alasan: 'terlambat' })).status, 409);
  // Hub sebagai simpul tidak bisa memakai endpoint terima untuk rujukan KELUAR.
  assert.equal((await A(ctx.cA, 'POST', `/grup-rs/rujukan/${g1}/terima`, { pasien_id: pas[0].insertId })).status, 404);
});

test('SSO grup: nonaktif bawaan, pemetaan peran lokal, sekali pakai, wajib 2FA, cabut pemetaan', opts, async () => {
  await persiapan();
  const buka = async () => {
    const r = await H(ctx.cH, 'POST', '/grup-rs/sso/buka', { anggota_id: ctx.anggotaId });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.match(r.json.data.url, /^http:\/\/localhost:3000\/login\/grup#token=/);
    return decodeURIComponent(r.json.data.url.split('#token=')[1]);
  };
  assert.equal((await H(ctx.cTerbatas, 'POST', '/grup-rs/sso/buka', { anggota_id: ctx.anggotaId })).status, 403);
  const t0 = await buka();
  const nonaktif = await A(null, 'POST', '/grup-rs/sso/masuk', { token: t0 });
  assert.equal(nonaktif.status, 403);
  assert.equal(nonaktif.json.error.code, 'SSO_NONAKTIF');
  assert.equal((await A(ctx.cA, 'PATCH', '/grup-rs/konfigurasi/opsi', { sso_aktif: true })).status, 200);

  const peranB = await qB('SELECT id, kode FROM peran WHERE kode IN (?)', [['SUPERADMIN', 'MANAJEMEN']]);
  const sa = peranB.find((p) => p.kode === 'SUPERADMIN');
  const mj = peranB.find((p) => p.kode === 'MANAJEMEN');
  assert.equal((await A(ctx.cA, 'POST', '/grup-rs/sso/pemetaan', { peran_hub: 'SUPERADMIN', peran_id: sa.id })).status, 422, 'Super Admin tidak boleh dipetakan');
  const t1 = await buka();
  const belum = await A(null, 'POST', '/grup-rs/sso/masuk', { token: t1 });
  assert.equal(belum.status, 403);
  assert.equal(belum.json.error.code, 'SSO_BELUM_DIPETAKAN');
  const pm = await A(ctx.cA, 'POST', '/grup-rs/sso/pemetaan', { peran_hub: 'SUPERADMIN', peran_id: mj.id });
  assert.equal(pm.status, 201, JSON.stringify(pm.json));
  ctx.pemetaanId = pm.json.data.id;
  assert.equal((await A(ctx.cA, 'POST', '/grup-rs/sso/pemetaan', { peran_hub: 'SUPERADMIN', peran_id: mj.id })).status, 409);

  const t2 = await buka();
  const sesi = jar();
  const masuk = await A(sesi, 'POST', '/grup-rs/sso/masuk', { token: t2 });
  assert.equal(masuk.status, 200, JSON.stringify(masuk.json));
  const me = await A(sesi, 'GET', '/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.json.data.peran.kode, 'MANAJEMEN');
  assert.match(me.json.data.username, /^g\./);
  ctx.akunSso = me.json.data.id;
  const audit = await qB1("SELECT data FROM audit_log WHERE aksi = 'LOGIN' AND pengguna_id = ? ORDER BY id DESC LIMIT 1", [ctx.akunSso]);
  assert.equal(audit.data.metode, 'SSO_GRUP');
  // Sekali pakai, token palsu, token untuk RS lain.
  assert.equal((await A(null, 'POST', '/grup-rs/sso/masuk', { token: t2 })).status, 401);
  assert.equal((await A(null, 'POST', '/grup-rs/sso/masuk', { token: `${t2.slice(0, -6)}AAAAAA` })).status, 401);
  const lain = jwt.sign({ usr: 'admin', peran: 'SUPERADMIN', mfa: 1 }, 'kunci-lain-yang-tidak-sah', { algorithm: 'HS256', expiresIn: 60, issuer: KODE_HUB, audience: KODE_A, subject: '1', jwtid: crypto.randomUUID() });
  assert.equal((await A(null, 'POST', '/grup-rs/sso/masuk', { token: lain })).status, 401);

  // Wajib 2FA pada pemetaan: sesi hub uji tanpa 2FA → ditolak.
  assert.equal((await A(ctx.cA, 'PATCH', `/grup-rs/sso/pemetaan/${ctx.pemetaanId}`, { wajib_2fa: true })).status, 200);
  const w = await A(null, 'POST', '/grup-rs/sso/masuk', { token: await buka() });
  assert.equal(w.status, 403);
  assert.equal(w.json.error.code, 'WAJIB_2FA_HUB');

  // Hapus pemetaan → sesi akun bayangan dicabut seketika.
  assert.equal((await A(ctx.cA, 'DELETE', `/grup-rs/sso/pemetaan/${ctx.pemetaanId}`)).status, 200);
  assert.equal((await A(sesi, 'GET', '/auth/me')).status, 401);
  assert.equal((await A(ctx.cATerbatas, 'GET', '/grup-rs/sso/pemetaan')).status, 403);
});

test('Rotasi kunci otomatis lalu cabut akses', opts, async () => {
  await persiapan();
  const lama = uraiPaket(ctx.paket).kunci;
  const rot = await H(ctx.cH, 'POST', `/grup-rs/anggota/${ctx.anggotaId}/rotasi`, {});
  assert.equal(rot.status, 200, JSON.stringify(rot.json));
  assert.notEqual(rot.json.data.kunci_anggota_id, lama.anggota.id);
  assert.equal((await qB1('SELECT kunci_hub_id FROM grup_rs_konfigurasi WHERE id = 1')).kunci_hub_id, rot.json.data.kunci_hub_id);
  // Kunci anggota lama langsung ditolak hub; kunci hub lama masih diterima anggota selama masa tenggang.
  assert.equal((await m2m(ctx.hub, lama.anggota, 'GET', '/hub/direktori')).status, 401);
  assert.equal((await m2m(ctx.agt, lama.hub, 'GET', '/anggota/ping')).status, 200);
  assert.equal((await H(ctx.cH, 'POST', `/grup-rs/anggota/${ctx.anggotaId}/uji`, {})).status, 200);
  assert.equal((await A(ctx.cA, 'GET', '/grup-rs/rujukan/direktori')).status, 200, 'anggota memakai kunci baru');

  assert.equal((await H(ctx.cH, 'POST', `/grup-rs/anggota/${ctx.anggotaId}/cabut`, {})).status, 422);
  const cb = await H(ctx.cH, 'POST', `/grup-rs/anggota/${ctx.anggotaId}/cabut`, { alasan: 'Uji pencabutan akses' });
  assert.equal(cb.status, 200, JSON.stringify(cb.json));
  assert.equal(cb.json.data.diberitahu, true);
  assert.equal((await qB1('SELECT status FROM grup_rs_konfigurasi WHERE id = 1')).status, 'DICABUT');
  assert.equal((await H(ctx.cH, 'POST', `/grup-rs/anggota/${ctx.anggotaId}/uji`, {})).status, 409);
  assert.equal((await A(ctx.cA, 'GET', '/grup-rs/rujukan/direktori')).status, 409);
  assert.equal((await m2m(ctx.agt, lama.hub, 'GET', '/anggota/ping')).status, 401, 'kunci dihapus saat dicabut');
  // Terbit ulang → paket baru, kunci lama tetap tidak berlaku.
  const tu = await H(ctx.cH, 'POST', `/grup-rs/anggota/${ctx.anggotaId}/terbitkan-ulang`, {});
  assert.equal(tu.status, 200);
  assert.equal(tu.json.data.anggota.status, 'MENUNGGU_AKTIVASI');
  assert.notEqual(uraiPaket(tu.json.data.paket_aktivasi).kunci.hub.id, lama.hub.id);
});

after(async () => {
  const hapus = async (fn) => {
    try {
      await fn();
    } catch {
      /* data uji yang masih dirujuk dibiarkan */
    }
  };
  if (dbOk && siap) {
    // ---- HUB
    await hapus(() => query('DELETE FROM grup_rujukan WHERE id IN (?)', [ids.hubRujukan.length ? ids.hubRujukan : [0]]));
    if (ids.hubRujukanLokal?.length) await hapus(() => query('DELETE FROM rujukan WHERE id IN (?)', [ids.hubRujukanLokal]));
    await hapus(() => query('DELETE FROM grup_rujukan_rute WHERE asal_kode IN (?) OR tujuan_kode IN (?)', [[KODE_A, KODE_B, KODE_HUB], [KODE_A, KODE_B, KODE_HUB]]));
    await hapus(() => query('DELETE FROM grup_kpi_snapshot WHERE rs_kode IN (?)', [[KODE_A, KODE_B, KODE_HUB]]));
    if (ids.hubPaket.length) await hapus(() => query('DELETE FROM grup_master_paket WHERE id IN (?)', [ids.hubPaket]));
    if (ids.hubAnggota.length) {
      await hapus(() => query('DELETE FROM grup_master_distribusi WHERE anggota_id IN (?)', [ids.hubAnggota]));
      await hapus(() => query('DELETE FROM grup_anggota WHERE id IN (?)', [ids.hubAnggota]));
    }
    if (ids.hubBarang.length) {
      await hapus(() => query('DELETE FROM formularium_rs WHERE barang_id IN (?)', [ids.hubBarang]));
      await hapus(() => query('DELETE FROM barang WHERE id IN (?)', [ids.hubBarang]));
    }
    if (ids.hubPasien.length) {
      await hapus(() => query('DELETE FROM akses_rm_log WHERE pasien_id IN (?)', [ids.hubPasien]));
      await hapus(() => query('DELETE FROM pasien WHERE id IN (?)', [ids.hubPasien]));
    }
    if (ids.hubPengguna.length) await hapus(() => query('DELETE FROM pengguna WHERE id IN (?)', [ids.hubPengguna]));
    if (ids.hubPeran.length) await hapus(() => query('DELETE FROM peran WHERE id IN (?)', [ids.hubPeran]));
    await hapus(() => pulihkanKonf(query, konfAwalHub));
    // ---- ANGGOTA
    await hapus(() => qB("DELETE FROM grup_rujukan WHERE mitra_kode IN (?)", [[KODE_HUB, KODE_B]]));
    if (ids.agtRujukan.length) await hapus(() => qB('DELETE FROM rujukan WHERE id IN (?)', [ids.agtRujukan]));
    if (ids.agtPasien.length) {
      await hapus(() => qB('DELETE FROM akses_rm_log WHERE pasien_id IN (?)', [ids.agtPasien]));
      await hapus(() => qB('DELETE FROM pasien WHERE id IN (?)', [ids.agtPasien]));
    }
    await hapus(async () => {
      const m = await qB('SELECT id FROM grup_master_masuk WHERE hub_kode = ?', [KODE_HUB]);
      if (m.length) {
        await qB('DELETE FROM grup_master_sinkron_log WHERE masuk_id IN (?)', [m.map((x) => x.id)]);
        await qB('DELETE FROM grup_master_masuk WHERE id IN (?)', [m.map((x) => x.id)]);
      }
    });
    if (ids.agtBarang.length) {
      await hapus(() => qB('DELETE FROM formularium_rs WHERE barang_id IN (?)', [ids.agtBarang]));
      await hapus(() => qB('DELETE FROM barang WHERE id IN (?)', [ids.agtBarang]));
    }
    await hapus(async () => {
      const akun = await qB('SELECT pengguna_id FROM grup_sso_akun WHERE hub_kode = ?', [KODE_HUB]);
      const pid = akun.map((a) => a.pengguna_id);
      if (pid.length) {
        await qB('DELETE FROM grup_sso_akun WHERE pengguna_id IN (?)', [pid]);
        await qB('DELETE FROM sesi WHERE pengguna_id IN (?)', [pid]);
        await qB('DELETE FROM pengguna WHERE id IN (?)', [pid]);
      }
    });
    if (ctx.pemetaanId) await hapus(() => qB('DELETE FROM grup_sso_pemetaan WHERE id = ?', [ctx.pemetaanId]));
    if (ctx.agtPenggunaTerbatas) await hapus(() => qB('DELETE FROM pengguna WHERE id = ?', [ctx.agtPenggunaTerbatas]));
    if (ctx.agtPeranTerbatas) await hapus(() => qB('DELETE FROM peran WHERE id = ?', [ctx.agtPeranTerbatas]));
    await hapus(() => pulihkanKonf(qB, konfAwalAgt));
  }
  serverHub?.close();
  if (worker) {
    await new Promise((r) => {
      const t = setTimeout(r, 3000);
      worker.once('message', () => {
        clearTimeout(t);
        r();
      });
      worker.postMessage('stop');
    });
    await worker.terminate();
  }
  await poolB?.end();
  const { tutupPekerja } = await import('../src/core/pekerja.js');
  await tutupPekerja();
  await pool.end();
});

/** Kembalikan baris konfigurasi grup ke keadaan sebelum uji. */
async function pulihkanKonf(fn, row) {
  if (!row) return;
  const kolom = Object.keys(row).filter((k) => k !== 'id' && k !== 'updated_at');
  await fn(`UPDATE grup_rs_konfigurasi SET ${kolom.map((k) => `${k} = ?`).join(', ')} WHERE id = 1`, kolom.map((k) => row[k]));
}
