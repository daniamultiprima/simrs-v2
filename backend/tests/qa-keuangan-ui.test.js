/**
 * Uji regresi QA UI area KEUANGAN (kasir, penjamin, klaim, akuntansi, SDM, penggajian, laporan).
 * Setiap uji di sini mewakili bug yang ditemukan saat menguji lewat frontend.
 *
 *   DB_PORT=3307 DB_NAME=<db uji> node --test tests/qa-keuangan-ui.test.js
 * Uji yang butuh DB dilewati bila DB tidak terjangkau / memakai port 3306 (DB kerja).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { aturKeepAlive, KEEP_ALIVE_MS } = await import('../src/utils/keep-alive.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) tidak tersedia' };

let server;
let base;
let cookie;
async function siapkan() {
  if (server) return;
  const { createApp } = await import('../src/app.js');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}
const api = (method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    body: await r.json().catch(() => null),
  }));

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  await pool.end().catch(() => {});
});

// Bug: HTTP 500 acak ("Failed to proxy … ECONNRESET") dari proxy Next.js — keepAliveTimeout
// bawaan Node 5 dtk lebih pendek dari batas idle koneksi proxy.
test('server API menahan koneksi keep-alive lebih lama dari proxy (≥ 60 dtk)', () => {
  const s = aturKeepAlive(http.createServer());
  assert.ok(s.keepAliveTimeout >= 60_000, `keepAliveTimeout ${s.keepAliveTimeout}`);
  assert.equal(s.keepAliveTimeout, KEEP_ALIVE_MS);
  assert.ok(s.headersTimeout > s.keepAliveTimeout, 'headersTimeout harus > keepAliveTimeout');
});

// Bug: kartu "Pending rate" di halaman Klaim JKN menampilkan "null klaim terkirim"
// karena SUM() bernilai NULL pada periode tanpa klaim.
test('metrik klaim periode kosong bernilai angka (bukan null)', opts, async () => {
  await siapkan();
  const r = await api('GET', '/klaim/metrik?dari=1990-01-01&sampai=1990-01-31');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const m = r.body.data;
  for (const k of ['total', 'terkirim', 'pending', 'dispute', 'tidak_layak', 'dibayar', 'total_tarif_rs', 'total_tarif_klaim', 'total_dibayar']) {
    assert.equal(typeof m[k], 'number', `${k} = ${JSON.stringify(m[k])}`);
    assert.equal(m[k], 0, k);
  }
  assert.equal(m.pending_rate, 0);
});

// Bug: menambah rekening kas/bank dengan akun yang sudah dipakai rekening lain hanya
// menampilkan "Data sudah ada (duplikat)" tanpa menunjuk field — pengguna bingung.
test('rekening kas/bank: akun/kode yang sudah dipakai ditolak dengan pesan & field jelas', opts, async () => {
  await siapkan();
  const ada = await queryOne('SELECT r.kode, r.akun_id, a.kode AS akun_kode FROM rekening_kas r JOIN akun a ON a.id = r.akun_id ORDER BY r.id LIMIT 1');
  const r1 = await api('POST', '/akuntansi/rekening', { kode: 'QAUJI-REK', nama: 'Rekening Uji', jenis: 'BANK', akun_id: ada.akun_id, aktif: true });
  assert.equal(r1.status, 409, JSON.stringify(r1.body));
  assert.match(r1.body.error.message, new RegExp(`Akun ${ada.akun_kode} sudah dipakai`));
  assert.ok(r1.body.error.details?.akun_id, 'details.akun_id harus ada');
  const r2 = await api('POST', '/akuntansi/rekening', { kode: ada.kode, nama: 'Rekening Uji', jenis: 'BANK', akun_id: ada.akun_id, aktif: true });
  assert.equal(r2.status, 409);
  assert.ok(r2.body.error.details?.kode, 'details.kode harus ada');
});

// Bug: capaian penilaian kinerja kosong/bukan angka (UI mengirim null) disimpan sebagai 0
// → nilai "Sangat Kurang" tanpa peringatan (z.coerce.number(null) === 0).
test('penilaian kinerja: capaian null / bukan angka ditolak 422', opts, async () => {
  await siapkan();
  const peg = await queryOne('SELECT id FROM sdm_pegawai WHERE aktif = 1 AND pengguna_id IS NULL ORDER BY id LIMIT 1');
  if (!peg) return;
  for (const capaian of [null, '', 'abc']) {
    const r = await api('POST', '/sdm/penilaian', { pegawai_id: peg.id, periode: '1999', indikator: [{ nama: 'Uji', bobot: 50, target: 100, capaian }] });
    assert.equal(r.status, 422, `capaian=${JSON.stringify(capaian)} → ${r.status} ${JSON.stringify(r.body)}`);
  }
  const ok = await api('POST', '/sdm/penilaian', { pegawai_id: peg.id, periode: '1999', indikator: [{ nama: 'Uji', bobot: 50, target: 100, capaian: 90 }] });
  assert.ok([200, 201].includes(ok.status), JSON.stringify(ok.body));
  await queryOne("DELETE FROM sdm_penilaian WHERE pegawai_id = ? AND periode = '1999'", [peg.id]).catch(() => {});
});

// Bug: "Ubah nilai" parameter gaji dengan isian bukan angka (UI mengirim null) tersimpan 0
// (mis. maks biaya jabatan PPh 21 → Rp 0) karena z.coerce.number(null) === 0.
test('parameter gaji & PTKP: nilai null / kosong / bukan angka ditolak, nilai lama utuh', opts, async () => {
  await siapkan();
  const p = await queryOne('SELECT kunci, nilai FROM gaji_parameter ORDER BY kunci LIMIT 1');
  if (!p) return;
  for (const nilai of [null, '', 'abc']) {
    const r = await api('PUT', `/penggajian/parameter/${p.kunci}`, { nilai });
    assert.equal(r.status, 422, `nilai=${JSON.stringify(nilai)} → ${r.status}`);
  }
  const masih = await queryOne('SELECT nilai FROM gaji_parameter WHERE kunci = ?', [p.kunci]);
  assert.equal(Number(masih.nilai), Number(p.nilai));
  const ptkp = await queryOne('SELECT status FROM gaji_ptkp LIMIT 1');
  if (ptkp) assert.equal((await api('PUT', `/penggajian/ptkp/${encodeURIComponent(ptkp.status)}`, { nilai: null })).status, 422);
});

// Bug: kode akun COA ganda hanya memunculkan "Data sudah ada (duplikat)" tanpa menunjuk field.
test('bagan akun: kode ganda ditolak dengan pesan & field kode', opts, async () => {
  await siapkan();
  const a = await queryOne('SELECT kode, tipe, saldo_normal, kategori, arus_kas FROM akun WHERE is_header = 0 ORDER BY id LIMIT 1');
  const r = await api('POST', '/akuntansi/akun', { kode: a.kode, nama: 'Duplikat uji', induk_id: null, tipe: a.tipe, saldo_normal: a.saldo_normal, kategori: a.kategori, arus_kas: a.arus_kas, is_header: false, aktif: true });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.match(r.body.error.message, new RegExp(`Kode ${a.kode} sudah dipakai`));
  assert.ok(r.body.error.details?.kode);
});

// Bug: tab Gaji pegawai menampilkan komponen POTONGAN di atas (ORDER BY jenis DESC) →
// nominal gaji pokok mudah terisi ke "Potongan koperasi".
test('komponen gaji tetap pegawai: pendapatan tampil sebelum potongan', opts, async () => {
  await siapkan();
  const peg = await queryOne('SELECT id FROM sdm_pegawai WHERE deleted_at IS NULL ORDER BY id LIMIT 1');
  if (!peg) return;
  const r = await api('GET', `/penggajian/komponen-pegawai/${peg.id}`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const jenis = r.body.data.map((k) => k.jenis);
  assert.equal(jenis[0], 'PENDAPATAN');
  assert.ok(jenis.lastIndexOf('PENDAPATAN') < jenis.indexOf('POTONGAN') || !jenis.includes('POTONGAN'), jenis.join(','));
});
