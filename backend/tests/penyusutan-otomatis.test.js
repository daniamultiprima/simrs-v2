/**
 * Penyusutan aset otomatis (akuntansi/aset.js → penyusutanOtomatis, dijadwalkan di akuntansi/module.js).
 *   - nonaktif secara bawaan; aktif lewat Pengaturan → Aset (PUT /akuntansi/pengaturan/aset);
 *   - menunggu tanggal hari_posting; memposting BULAN LALU sekali (idempoten), jurnal seimbang, tanpa user;
 *   - bila bulan itu sudah diposting manual → dilewati.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/penyusutan-otomatis.test.js
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');

let dbOk = true;
try {
  await pingDatabase();
} catch {
  dbOk = false;
}
const opts = { skip: !dbOk && 'DB uji tidak tersedia' };

let server;
let base;
let cookie;
const T = Date.now().toString().slice(-6);
const jurnalUji = [];
const asetUji = [];
let setelanAwal;

async function setup() {
  const { createApp } = await import('../src/app.js');
  const { env } = await import('../src/config/env.js');
  assert.notEqual(env.DB_PORT, 3306, 'JANGAN jalankan uji ini terhadap database kerja (3306)');
  const u = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
  setelanAwal = await queryOne("SELECT nilai FROM akuntansi_pengaturan WHERE kunci = 'aset'");
}
let siap = null;
const ready = () => (siap ??= setup());
const call = (method, path, body) =>
  fetch(`${base}${path}`, {
    method,
    headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: body ? JSON.stringify(body) : undefined,
  }).then(async (r) => ({ status: r.status, json: await r.json() }));

/** Tahun uji 2040–2089 yang bulan-bulan uji (Mei, Juni) belum berjurnal penyusutan. */
async function tahunBebas() {
  for (let i = 0; i < 50; i++) {
    const y = 2040 + ((Number(T) + i * 7) % 50);
    const ada = await queryOne(
      "SELECT 1 FROM jurnal WHERE sumber = 'PENYUSUTAN' AND ref_tipe = 'periode' AND ref_id IN (?, ?) AND status IN ('DRAFT','DIAJUKAN','POSTED') LIMIT 1",
      [y * 100 + 5, y * 100 + 6],
    );
    if (!ada) return y;
  }
  throw new Error('tidak ada tahun uji bebas');
}

after(async () => {
  if (dbOk && siap) {
    for (const id of jurnalUji) {
      await query('DELETE FROM aset_penyusutan WHERE jurnal_id = ?', [id]).catch(() => {});
      await query('DELETE FROM jurnal_detail WHERE jurnal_id = ?', [id]).catch(() => {});
      await query('DELETE FROM jurnal WHERE id = ?', [id]).catch(() => {});
    }
    for (const id of asetUji) {
      await query('DELETE FROM aset_penyusutan WHERE aset_id = ?', [id]).catch(() => {});
      await query('DELETE FROM aset_tetap WHERE id = ?', [id]).catch(() => {});
    }
    if (setelanAwal) await query("UPDATE akuntansi_pengaturan SET nilai = ? WHERE kunci = 'aset'", [JSON.stringify(setelanAwal.nilai)]).catch(() => {});
    else await query("DELETE FROM akuntansi_pengaturan WHERE kunci = 'aset'").catch(() => {});
  }
  server?.close();
  await pool.end();
});

test('Penyusutan otomatis: nonaktif → tunggu hari_posting → posting bulan lalu sekali → idempoten', opts, async () => {
  await ready();
  const { penyusutanOtomatis } = await import('../src/modules/akuntansi/aset.js');
  const th = await tahunBebas();
  const a = await call('POST', '/akuntansi/aset', { kode: `PSO-${T}`, nama: 'PSO Komputer uji', kelompok: 'INVENTARIS', tanggal_perolehan: `${th}-01-01`, harga_perolehan: 2_400_000, nilai_residu: 0, umur_bulan: 24 });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  asetUji.push(a.json.data.id);

  // Bawaan nonaktif.
  assert.equal((await call('PUT', '/akuntansi/pengaturan/aset', { penyusutan_otomatis: false, hari_posting: 3 })).status, 200);
  assert.deepEqual(await penyusutanOtomatis(new Date(th, 5, 10)), { dilewati: 'nonaktif' });

  // Validasi pengaturan: hari_posting 1–28.
  assert.equal((await call('PUT', '/akuntansi/pengaturan/aset', { penyusutan_otomatis: true, hari_posting: 31 })).status, 422);
  const p = await call('PUT', '/akuntansi/pengaturan/aset', { penyusutan_otomatis: true, hari_posting: 3 });
  assert.equal(p.status, 200, JSON.stringify(p.json));
  const g = await call('GET', '/akuntansi/pengaturan');
  assert.deepEqual(g.json.data.aset, { penyusutan_otomatis: true, hari_posting: 3 });

  // Tanggal 2 Juni < hari_posting 3 → belum.
  assert.deepEqual(await penyusutanOtomatis(new Date(th, 5, 2)), { dilewati: 'belum waktunya' });

  // Tanggal 3 Juni → posting Mei.
  const h = await penyusutanOtomatis(new Date(th, 5, 3, 9));
  assert.equal(h.tahun, th);
  assert.equal(h.bulan, 5);
  assert.ok(h.jurnal, JSON.stringify(h));
  const j = await queryOne("SELECT * FROM jurnal WHERE sumber = 'PENYUSUTAN' AND ref_tipe = 'periode' AND ref_id = ? AND status = 'POSTED'", [th * 100 + 5]);
  assert.ok(j);
  jurnalUji.push(j.id);
  assert.equal(j.no_jurnal, h.jurnal);
  assert.equal(j.dibuat_oleh, null, 'dibuat sistem');
  assert.match(j.keterangan, /otomatis/);
  assert.equal(new Date(j.tanggal).getDate(), 31, 'bertanggal akhir bulan Mei');
  const sum = await queryOne('SELECT SUM(debit) AS d, SUM(kredit) AS k FROM jurnal_detail WHERE jurnal_id = ?', [j.id]);
  assert.equal(Number(sum.d), Number(sum.k), 'jurnal seimbang');
  const real = await queryOne('SELECT nilai, jurnal_id FROM aset_penyusutan WHERE aset_id = ? AND tahun = ? AND bulan = 5', [asetUji[0], th]);
  assert.equal(Number(real.nilai), 100_000, '2.400.000 / 24 bulan');
  assert.equal(real.jurnal_id, j.id);

  // Putaran berikutnya (bulan yang sama) → sudah, tidak ada jurnal ganda.
  const lagi = await penyusutanOtomatis(new Date(th, 5, 20));
  assert.equal(lagi.dilewati, 'sudah');
  assert.equal(Number((await queryOne("SELECT COUNT(*) AS n FROM jurnal WHERE sumber = 'PENYUSUTAN' AND ref_id = ? AND status = 'POSTED'", [th * 100 + 5])).n), 1);

  // Bulan berikutnya sudah diposting manual dulu → otomatis melewatinya.
  const m = await call('POST', '/akuntansi/aset/penyusutan', { tahun: th, bulan: 6 });
  assert.equal(m.status, 200, JSON.stringify(m.json));
  jurnalUji.push(m.json.data.jurnal.id);
  const lewat = await penyusutanOtomatis(new Date(th, 6, 5));
  assert.equal(lewat.dilewati, 'sudah');
});
