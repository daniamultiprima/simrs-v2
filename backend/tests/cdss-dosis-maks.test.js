/**
 * Uji KEBIJAKAN KFT: DOSIS MELEBIHI BATAS MAKSIMUM DITAHAN SERVER.
 *
 * Dulu CDSS hanya MEMPERINGATKAN dosis berlebih (MAYOR) dan dialog "Tetap kirim" di resep-panel yang
 * mencegahnya — klien lain / API langsung lolos. Kini POST /farmasi/resep menolak 409 DOSIS_MELEBIHI_MAKS
 * kecuali membawa `cdss_alasan` (≥ 10 karakter) → override tercatat di cdss_override (menu CDSS → Log override).
 *
 *   1. Fungsi murni: kode peringatan DOSIS_MAKS_* & dosisMelebihiMaks (INFO "catat berat badan" tidak termasuk).
 *   2. E2E (createApp().listen(0) + cookie JWT) terhadap DATABASE UJI:
 *      dosis normal → 201 · tanpa override → 409 · alasan pendek → 422 · override sah → 201 + baris log
 *      override (siapa, obat, alasan) yang tampil di GET /cdss/override · /cdss/cek-resep memberi tanda
 *      dosis_ditahan · kebijakan dinonaktifkan → 201 tanpa alasan (lalu dipulihkan) · peringatan MAYOR
 *      bukan dosis (duplikasi zat) tidak ditahan.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test --test-concurrency=1 tests/cdss-dosis-maks.test.js
 *
 * Bagian E2E dilewati bila DB tidak terjangkau atau DB_PORT=3306 (database kerja). Data uji berawalan "UJIDM".
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const cdss = await import('../src/modules/cdss/cdss.service.js');
const kes = await import('../src/modules/farmasi-klinis/keselamatan.service.js');
const { query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM cdss_override LIMIT 1');
    await queryOne('SELECT 1 FROM farmasi_kebijakan LIMIT 1');
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) tidak tersedia' };

test('dosisMelebihiMaks: hanya peringatan DOSIS berkode DOSIS_MAKS_* (bukan INFO berat badan / MAYOR lain)', () => {
  const p = [
    { level: 'MAYOR', jenis: 'DOSIS', kode: 'DOSIS_MAKS_HARIAN', pesan: 'a' },
    { level: 'MAYOR', jenis: 'DOSIS', kode: 'DOSIS_MAKS_SEKALI', pesan: 'b' },
    { level: 'MAYOR', jenis: 'DOSIS', kode: 'DOSIS_MAKS_ANAK', pesan: 'c' },
    { level: 'INFO', jenis: 'DOSIS', pesan: 'catat berat badan' },
    { level: 'MAYOR', jenis: 'INTERAKSI', pesan: 'd' },
    { level: 'MAYOR', jenis: 'DUPLIKASI', pesan: 'e' },
  ];
  assert.deepEqual(cdss.dosisMelebihiMaks(p).map((x) => x.pesan), ['a', 'b', 'c']);
  assert.deepEqual(cdss.dosisMelebihiMaks(null), []);
  assert.equal(kes.KEBIJAKAN_BAWAAN.cdss_tahan_dosis_maks, true, 'bawaan AKTIF');
});

// =============================================================================
// E2E
// =============================================================================
const RUN = `UJIDM${Date.now().toString().slice(-7)}`;
const ids = { resep: [] };
let server;
let base;
let cookie;
let kebijakanAwal; // baris farmasi_kebijakan cdss_tahan_dosis_maks sebelum uji (dipulihkan di akhir)

async function setup() {
  const { createApp } = await import('../src/app.js');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  ids.admin = admin.id;
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  kebijakanAwal = await queryOne("SELECT nilai FROM farmasi_kebijakan WHERE kunci = 'cdss_tahan_dosis_maks'");
  await query("DELETE FROM farmasi_kebijakan WHERE kunci = 'cdss_tahan_dosis_maks'"); // pakai bawaan (AKTIF)
  kes.invalidateKebijakan();

  const unit = await queryOne("SELECT id FROM unit WHERE jenis = 'RAWAT_INAP' AND aktif = 1 ORDER BY id LIMIT 1");
  const pj = await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'");
  ids.depo = (await queryOne("SELECT id FROM unit WHERE jenis = 'FARMASI' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1")).id;
  ids.pasien = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, 'UJIDM Pasien', 'P', '1985-01-01')", [RUN.slice(-10)])).insertId;
  ids.kunjungan = (await query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, unit_id, penjamin_id, jenis, status, waktu_daftar, waktu_mulai) VALUES (?, ?, ?, ?, 'RI', 'DILAYANI', NOW(), NOW())",
    [RUN, ids.pasien, unit.id, pj.id],
  )).insertId;
  // Aturan cdss_dosis "paracetamol" (maks 1.000 mg sekali, 4.000 mg/hari) dari data awal migrasi CDSS.
  assert.ok(await queryOne("SELECT id FROM cdss_dosis WHERE zat = 'paracetamol' AND aktif = 1 AND maks_harian_mg = 4000"), 'aturan dosis paracetamol tersedia');
  const obat = (nama, generik) =>
    query("INSERT INTO barang (kode, nama, nama_generik, jenis, bentuk, kekuatan, satuan, golongan, harga_jual, aktif) VALUES (?, ?, ?, 'OBAT', 'Tablet', '500 mg', 'Tablet', 'BEBAS', 1000, 1)", [`${RUN}${nama.slice(-1)}`, nama, generik]);
  ids.obat = (await obat('UJIDM Parasetamol A', 'Paracetamol')).insertId;
  ids.obat2 = (await obat('UJIDM Parasetamol B', 'Paracetamol')).insertId;

  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}

async function api(method, path, body) {
  const r = await fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json() };
}
const resep = (items, extra = {}) => api('POST', '/farmasi/resep', { kunjungan_id: ids.kunjungan, depo_id: ids.depo, items, ...extra });
const catat = (r) => {
  if (r.status === 201) ids.resep.push(r.json.data.id);
  return r;
};

test('E2E: dosis normal 201 · berlebih tanpa override 409 · alasan pendek 422 · override sah 201 + log override', opts, async () => {
  await setup();
  const normal = { barang_id: ids.obat, qty: 10, signa: '3x1' }; // 500 mg × 3 = 1.500 mg/hari
  const tinggi = { barang_id: ids.obat, qty: 12, signa: '4x3' }; // 1.500 mg sekali, 6.000 mg/hari

  // Pemeriksaan sebelum kirim memberi tanda bahwa server akan menahan.
  const cek = (await api('POST', '/cdss/cek-resep', { kunjungan_id: ids.kunjungan, items: [tinggi] })).json.data;
  assert.equal(cek.dosis_ditahan, true);
  assert.deepEqual(cek.peringatan.filter((p) => p.jenis === 'DOSIS').map((p) => p.kode).sort(), ['DOSIS_MAKS_HARIAN', 'DOSIS_MAKS_SEKALI']);
  assert.equal((await api('POST', '/cdss/cek-resep', { kunjungan_id: ids.kunjungan, items: [normal] })).json.data.dosis_ditahan, false);

  // Dosis normal → 201 tanpa dialog/override, tidak ada log override.
  const ok1 = catat(await resep([normal]));
  assert.equal(ok1.status, 201, JSON.stringify(ok1.json.error));
  assert.equal((await queryOne('SELECT COUNT(*) AS n FROM cdss_override WHERE resep_id = ?', [ok1.json.data.id])).n, 0);
  await query("UPDATE resep SET status = 'BATAL' WHERE id = ?", [ok1.json.data.id]); // obat aktif kunjungan tidak memicu duplikasi

  // Tanpa override → 409 DOSIS_MELEBIHI_MAKS (pesan menyebut obat, dosis diresepkan & batas).
  const tolak = await resep([tinggi]);
  assert.equal(tolak.status, 409);
  assert.equal(tolak.json.error.code, 'DOSIS_MELEBIHI_MAKS');
  assert.match(tolak.json.error.message, /UJIDM Parasetamol A/);
  assert.match(tolak.json.error.message, /6\.000 mg melebihi maksimum 4\.000 mg\/hari/);
  assert.match(tolak.json.error.message, /1\.500 mg melebihi maksimum 1\.000 mg/);
  assert.ok(tolak.json.error.details.peringatan.some((p) => p.kode === 'DOSIS_MAKS_HARIAN'));
  assert.equal((await queryOne('SELECT COUNT(*) AS n FROM resep WHERE kunjungan_id = ? AND status <> ?', [ids.kunjungan, 'BATAL'])).n, 0, 'resep tidak tersimpan');

  // Alasan pendek (setelah trim < 10 karakter) → 422 per kolom.
  const pendek = await resep([tinggi], { cdss_alasan: '  nyeri   ' });
  assert.equal(pendek.status, 422);
  assert.ok(pendek.json.error.details.cdss_alasan);

  // Override sah → 201 + baris cdss_override (pengguna, resep, alasan, peringatan dosis).
  const alasan = 'Nyeri kanker berat, dosis disepakati DPJP & apoteker';
  const sah = catat(await resep([tinggi], { cdss_alasan: alasan }));
  assert.equal(sah.status, 201, JSON.stringify(sah.json.error));
  const log = await queryOne('SELECT * FROM cdss_override WHERE resep_id = ?', [sah.json.data.id]);
  assert.ok(log, 'override tercatat');
  assert.equal(log.pengguna_id, ids.admin);
  assert.equal(log.kunjungan_id, ids.kunjungan);
  assert.equal(log.alasan, alasan);
  const per = typeof log.peringatan === 'string' ? JSON.parse(log.peringatan) : log.peringatan;
  assert.ok(per.some((p) => p.kode === 'DOSIS_MAKS_HARIAN' && p.barang.includes('UJIDM Parasetamol A')));
  // Tampil di menu CDSS → Log override.
  const daftar = (await api('GET', '/cdss/override?limit=50')).json.data;
  assert.ok(daftar.some((o) => o.resep_id === sah.json.data.id && o.alasan === alasan && o.pengguna_nama));
  await query("UPDATE resep SET status = 'BATAL' WHERE id = ?", [sah.json.data.id]);
});

test('E2E: peringatan MAYOR bukan dosis (duplikasi zat) tetap tidak ditahan', opts, async () => {
  const r = catat(await resep([{ barang_id: ids.obat, qty: 10, signa: '2x1' }, { barang_id: ids.obat2, qty: 10, signa: '2x1' }]));
  assert.equal(r.status, 201, JSON.stringify(r.json.error));
  assert.ok(r.json.data.cdss.some((p) => p.jenis === 'DUPLIKASI' && p.level === 'MAYOR'));
  await query("UPDATE resep SET status = 'BATAL' WHERE id = ?", [r.json.data.id]);
});

test('E2E: kebijakan cdss_tahan_dosis_maks dinonaktifkan KFT → dosis berlebih kembali hanya peringatan', opts, async () => {
  const set = await api('PUT', '/farmasi-klinis/kebijakan', { cdss_tahan_dosis_maks: false });
  assert.equal(set.status, 200);
  assert.equal(set.json.data.cdss_tahan_dosis_maks, false);
  const r = catat(await resep([{ barang_id: ids.obat, qty: 12, signa: '4x3' }]));
  assert.equal(r.status, 201, JSON.stringify(r.json.error));
  assert.ok(r.json.data.cdss.some((p) => p.kode === 'DOSIS_MAKS_HARIAN'), 'peringatan tetap dikembalikan');
  assert.equal((await queryOne('SELECT COUNT(*) AS n FROM cdss_override WHERE resep_id = ?', [r.json.data.id])).n, 0);
  assert.equal((await api('PUT', '/farmasi-klinis/kebijakan', { cdss_tahan_dosis_maks: true })).json.data.cdss_tahan_dosis_maks, true);
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  if (!dbOk || !ids.pasien) return;
  const del = (sql, p) => query(sql, p).catch(() => {});
  // Pulihkan kebijakan global DB uji seperti sebelum uji.
  if (kebijakanAwal) await del("INSERT INTO farmasi_kebijakan (kunci, nilai) VALUES ('cdss_tahan_dosis_maks', ?) ON DUPLICATE KEY UPDATE nilai = VALUES(nilai)", [JSON.stringify(kebijakanAwal.nilai)]);
  else await del("DELETE FROM farmasi_kebijakan WHERE kunci = 'cdss_tahan_dosis_maks'");
  kes.invalidateKebijakan();
  await del('DELETE FROM cdss_override WHERE kunjungan_id = ?', [ids.kunjungan]);
  await del('DELETE ri FROM resep_item ri JOIN resep r ON r.id = ri.resep_id WHERE r.kunjungan_id = ?', [ids.kunjungan]);
  await del('DELETE FROM resep WHERE kunjungan_id = ?', [ids.kunjungan]);
  await del('DELETE FROM tagihan WHERE kunjungan_id = ?', [ids.kunjungan]);
  await del('DELETE FROM kunjungan WHERE id = ?', [ids.kunjungan]);
  await del('DELETE FROM barang WHERE id IN (?)', [[ids.obat, ids.obat2]]);
  await del('DELETE FROM pasien WHERE id = ?', [ids.pasien]);
  const { pool } = await import('../src/db/pool.js');
  await pool.end();
});
