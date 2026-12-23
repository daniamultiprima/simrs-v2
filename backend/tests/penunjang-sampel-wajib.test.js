/**
 * Uji INPUT HASIL MANUAL WAJIB SETELAH SAMPEL/SPESIMEN DICATAT (QA3: hasil lab manual bisa diisi saat
 * order masih DITERIMA → waktu sampel kosong, TAT tidak akurat).
 *
 *  - LAB DITERIMA: PUT /hasil-lab & /hasil-teks → 409 SAMPEL_BELUM_DICATAT, tidak ada yang tersimpan.
 *  - POST /sampel → waktu sampel tercatat → PUT /hasil-lab 200 (status DIPROSES).
 *  - PA & MIKRO DITERIMA: PUT /hasil-pa / /hasil-mikro → 409 (spesimen belum diterima).
 *  - RADIOLOGI tidak punya tahap sampel: hasil langsung dari DITERIMA → 200.
 *  - Jalur alat (HL7/ASTM/LIS memanggil simpanHasilLab tanpa `manual`) TIDAK ditahan; waktu sampel tidak
 *    diisi otomatis (dibiarkan kosong — bukan waktu pengambilan sampel yang sebenarnya).
 *  - JENIS_BERSAMPEL (sampel.js) sama dengan JENIS[x].sampel.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test --test-concurrency=1 tests/penunjang-sampel-wajib.test.js
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { JENIS, simpanHasilLab } = await import('../src/modules/penunjang/penunjang.service.js');
const { JENIS_BERSAMPEL } = await import('../src/modules/penunjang/sampel.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne("SELECT id FROM pengguna WHERE username = 'admin'");
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) tidak tersedia' };

const T = Date.now().toString(36).slice(-6).toUpperCase();
const ids = { unit: [], pasien: [], kunjungan: [], order: [], layanan: [], param: [] };
let server;
let base;
let cookie;
let siap = null;
async function setup() {
  const { createApp } = await import('../src/app.js');
  const u = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}
const ready = () => (siap ??= setup());
const call = async (method, path, body) => {
  const r = await fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
};

let kid = null;
async function kunjungan() {
  if (kid) return kid;
  const unitPoli = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'Poli Uji Sampel', 'POLI')", [`SWP${T}`])).insertId;
  ids.unit.push(unitPoli);
  const penjamin = (await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'")).id;
  const pasien = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, 'PASIEN UJI SAMPEL', 'L', '1980-01-01')", [`SW${T}`])).insertId;
  ids.pasien.push(pasien);
  kid = (await query("INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, 'RJ', ?, ?, 'DILAYANI', NOW())", [`SW-${T}`, pasien, unitPoli, penjamin])).insertId;
  ids.kunjungan.push(kid);
  return kid;
}

/** Order DITERIMA (langsung via SQL, tanpa tagihan) berjenis `jenis` dengan satu pemeriksaan. */
let urut = 0;
async function orderDiterima(jenis, { parameter = false } = {}) {
  const k = await kunjungan();
  const n = ++urut;
  const unit = (await query('INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, ?)', [`SW${n}${jenis.slice(0, 3)}${T}`.slice(0, 20), `Unit Uji Sampel ${jenis}`, jenis])).insertId;
  ids.unit.push(unit);
  const layanan = (await query('INSERT INTO layanan (kode, nama, kategori) VALUES (?, ?, ?)', [`SWL${n}${jenis.slice(0, 3)}${T}`.slice(0, 20), `Pemeriksaan Uji Sampel ${jenis}`, jenis])).insertId;
  ids.layanan.push(layanan);
  let param = null;
  if (parameter) {
    param = (await query("INSERT INTO lab_parameter (layanan_id, kode, nama, satuan, tipe_hasil, rujukan_min, rujukan_max) VALUES (?, 'HB', 'Hemoglobin', 'g/dL', 'ANGKA', 12, 17)", [layanan])).insertId;
    ids.param.push(param);
  }
  const order = (await query("INSERT INTO order_penunjang (no_order, kunjungan_id, jenis, unit_tujuan_id, waktu_order, status) VALUES (?, ?, ?, ?, NOW(), 'DITERIMA')", [`SW${n}${jenis.slice(0, 3)}-${T}`, k, jenis, unit])).insertId;
  ids.order.push(order);
  const item = (await query('INSERT INTO order_penunjang_item (order_id, layanan_id, tarif) VALUES (?, ?, 0)', [order, layanan])).insertId;
  return { order, item, param, layanan };
}

test('JENIS_BERSAMPEL sama dengan konfigurasi JENIS (lab, PA, mikro; bukan radiologi/endoskopi)', () => {
  assert.deepEqual([...JENIS_BERSAMPEL].sort(), Object.keys(JENIS).filter((j) => JENIS[j].sampel).sort());
});

test('LAB: hasil manual ditolak 409 sebelum sampel dicatat; setelah POST /sampel → 200', opts, async () => {
  await ready();
  const { order, item, param } = await orderDiterima('LAB', { parameter: true });
  const lab = await call('PUT', `/penunjang/order/${order}/hasil-lab`, { hasil: [{ order_item_id: item, parameter_id: param, nilai: '13,5' }] });
  assert.equal(lab.status, 409, JSON.stringify(lab.json));
  assert.equal(lab.json.error.code, 'SAMPEL_BELUM_DICATAT');
  assert.match(lab.json.error.message, /Catat pengambilan sampel terlebih dahulu/);
  const teks = await call('PUT', `/penunjang/order/${order}/hasil-teks`, { items: [{ order_item_id: item, hasil_teks: 'Normal' }] });
  assert.equal(teks.status, 409, 'hasil teks lab juga ditahan');
  assert.equal((await queryOne('SELECT COUNT(*) AS n FROM hasil_lab WHERE order_item_id = ?', [item])).n, 0);
  assert.equal((await queryOne('SELECT o.status FROM order_penunjang o JOIN order_penunjang_item oi ON oi.order_id = o.id WHERE oi.id = ?', [item])).status, 'DITERIMA');

  const s = await call('POST', `/penunjang/order/${order}/sampel`);
  assert.equal(s.status, 200, JSON.stringify(s.json));
  assert.equal(s.json.data.status, 'SAMPEL_DIAMBIL');
  assert.ok(s.json.data.waktu_sampel, 'waktu sampel tercatat');
  const ok = await call('PUT', `/penunjang/order/${order}/hasil-lab`, { hasil: [{ order_item_id: item, parameter_id: param, nilai: '13,5' }] });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.data.status, 'DIPROSES');
  // Koreksi hasil saat DIPROSES tetap boleh.
  assert.equal((await call('PUT', `/penunjang/order/${order}/hasil-lab`, { hasil: [{ order_item_id: item, parameter_id: param, nilai: '13,8' }] })).status, 200);
});

test('Hasil alat (HL7/ASTM/LIS → simpanHasilLab tanpa manual) tidak ditahan; waktu sampel tidak diisi otomatis', opts, async () => {
  await ready();
  const { order, item, param } = await orderDiterima('LAB', { parameter: true });
  const { kritis } = await simpanHasilLab(order, [{ order_item_id: item, parameter_id: param, nilai: '14.1' }], { id: null });
  assert.deepEqual(kritis, []);
  const o = await queryOne('SELECT status, waktu_sampel FROM order_penunjang WHERE id = ?', [order]);
  assert.equal(o.status, 'DIPROSES');
  assert.equal(o.waktu_sampel, null);
  // Angka dari alat memakai titik desimal → disimpan dalam tulisan Indonesia agar tidak terbaca ribuan
  // (mis. berat jenis urine "1.025" dulu tersimpan & dihitung 1025).
  assert.equal((await queryOne('SELECT nilai FROM hasil_lab WHERE order_item_id = ?', [item])).nilai, '14,1');
});

test('PA & MIKRO: hasil manual ditolak sebelum spesimen diterima; RADIOLOGI tanpa tahap sampel → 200', opts, async () => {
  await ready();
  const pa = await orderDiterima('PA');
  const rPa = await call('PUT', `/penunjang/order/${pa.order}/hasil-pa`, { items: [{ order_item_id: pa.item, mikroskopis: '<p>Sel atipik</p>', kesimpulan: 'Uji' }] });
  assert.equal(rPa.status, 409, JSON.stringify(rPa.json));
  assert.match(rPa.json.error.message, /penerimaan spesimen/);
  assert.equal((await call('POST', `/penunjang/order/${pa.order}/sampel`)).status, 200);
  assert.equal((await call('PUT', `/penunjang/order/${pa.order}/hasil-pa`, { items: [{ order_item_id: pa.item, mikroskopis: '<p>Sel atipik</p>', kesimpulan: 'Uji' }] })).status, 200);

  const mikro = await orderDiterima('MIKRO');
  const rMk = await call('PUT', `/penunjang/order/${mikro.order}/hasil-mikro`, { items: [{ order_item_id: mikro.item, spesimen: 'Darah', hasil_kultur: 'TIDAK_TUMBUH' }] });
  assert.equal(rMk.status, 409, JSON.stringify(rMk.json));
  assert.equal(rMk.json.error.code, 'SAMPEL_BELUM_DICATAT');

  const rad = await orderDiterima('RADIOLOGI');
  const rRad = await call('PUT', `/penunjang/order/${rad.order}/hasil-radiologi`, { items: [{ order_item_id: rad.item, hasil_teks: 'Cor dan pulmo normal', kesan: 'Normal' }] });
  assert.equal(rRad.status, 200, JSON.stringify(rRad.json));
  assert.equal((await call('POST', `/penunjang/order/${rad.order}/sampel`)).status, 400, 'radiologi tidak punya tahap sampel');
});

after(async () => {
  const hapus = async (sql, p) => {
    try {
      await query(sql, p);
    } catch {
      /* data uji yang masih dirujuk dibiarkan */
    }
  };
  try {
    if (dbOk && ids.order.length) {
      await hapus('DELETE h FROM hasil_lab h JOIN order_penunjang_item oi ON oi.id = h.order_item_id WHERE oi.order_id IN (?)', [ids.order]);
      await hapus('DELETE h FROM hasil_pa h JOIN order_penunjang_item oi ON oi.id = h.order_item_id WHERE oi.order_id IN (?)', [ids.order]);
      await hapus('DELETE h FROM hasil_mikro h JOIN order_penunjang_item oi ON oi.id = h.order_item_id WHERE oi.order_id IN (?)', [ids.order]);
      await hapus('DELETE FROM order_penunjang_item WHERE order_id IN (?)', [ids.order]);
      await hapus('DELETE FROM order_penunjang WHERE id IN (?)', [ids.order]);
    }
    if (dbOk) {
      if (ids.param.length) await hapus('DELETE FROM lab_parameter WHERE id IN (?)', [ids.param]);
      if (ids.layanan.length) await hapus('DELETE FROM layanan WHERE id IN (?)', [ids.layanan]);
      if (ids.kunjungan.length) {
        await hapus('DELETE FROM akses_rm_log WHERE kunjungan_id IN (?)', [ids.kunjungan]);
        await hapus('DELETE FROM kunjungan WHERE id IN (?)', [ids.kunjungan]);
      }
      if (ids.pasien.length) await hapus('DELETE FROM pasien WHERE id IN (?)', [ids.pasien]);
      for (const u of ids.unit) await hapus('DELETE FROM unit WHERE id = ?', [u]);
    }
  } finally {
    server?.close();
    await pool.end();
  }
});
