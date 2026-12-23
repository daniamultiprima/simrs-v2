/**
 * Uji regresi QA frontend area PENUNJANG, FARMASI, LOGISTIK, MASTER DATA, IMPOR/EKSPOR.
 * Setiap uji mewakili bug yang ditemukan saat menguji lewat UI.
 *
 *   DB_PORT=3307 DB_NAME=<db uji> node --test tests/qa-penunjang-farmasi.test.js
 * Uji yang butuh DB dilewati bila DB tidak terjangkau atau DB_PORT=3306 (database kerja).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { hitungFlag, teksRujukan, bolehValidasiJenis } = await import('../src/modules/penunjang/penunjang.service.js');
const { bolehTelaah } = await import('../src/modules/farmasi/resep.service.js');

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

let server;
let base;
let cookie;
let siap = null;
async function setup() {
  const { createApp } = await import('../src/app.js');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}
const ready = () => (siap ??= setup());
const call = (method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    json: await r.json().catch(() => null),
  }));

const T = Date.now().toString(36).slice(-6).toUpperCase();
const ids = { pasien: [], kunjungan: [] };
async function kunjunganBaru() {
  const unitId = (await queryOne("SELECT id FROM unit WHERE jenis = 'POLI' AND deleted_at IS NULL ORDER BY id LIMIT 1")).id;
  const penjamin = (await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'")).id;
  const pasienId = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, 'PASIEN UJI QA PENUNJANG', 'P', '1980-01-01')", [`QP${T}${ids.pasien.length}`])).insertId;
  ids.pasien.push(pasienId);
  const kid = (await query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, 'RJ', ?, ?, 'DILAYANI', NOW() - INTERVAL 1 HOUR)",
    [`UJIQP-${T}-${ids.kunjungan.length}`, pasienId, unitId, penjamin],
  )).insertId;
  ids.kunjungan.push(kid);
  return kid;
}

after(async () => {
  try {
    if (dbOk && ids.kunjungan.length) {
      const kids = ids.kunjungan;
      await query('DELETE FROM order_penunjang WHERE kunjungan_id IN (?)', [kids]);
      await query('DELETE ti FROM tagihan_item ti JOIN tagihan t ON t.id = ti.tagihan_id WHERE t.kunjungan_id IN (?)', [kids]);
      await query('DELETE FROM tagihan WHERE kunjungan_id IN (?)', [kids]);
      await query('DELETE FROM tindakan WHERE kunjungan_id IN (?)', [kids]);
      await query('DELETE FROM akses_rm_log WHERE kunjungan_id IN (?) OR pasien_id IN (?)', [kids, ids.pasien]);
      await query('DELETE FROM kunjungan WHERE id IN (?)', [kids]);
      await query('DELETE FROM pasien WHERE id IN (?)', [ids.pasien]);
    }
  } finally {
    server?.close();
    await pool.end();
  }
});

test('flag hasil lab memahami format angka Indonesia (titik ribuan, koma desimal)', () => {
  const trombositPerUl = { tipe_hasil: 'ANGKA', rujukan_min: 150000, rujukan_max: 450000, kritis_min: 20000, kritis_max: 1000000 };
  assert.equal(hitungFlag(trombositPerUl, '150.000'), 'N'); // dulu dibaca 150 → KRITIS ↓
  assert.equal(hitungFlag(trombositPerUl, '1.250.000'), 'HH'); // dulu NaN → "A"
  const kreatinin = { tipe_hasil: 'ANGKA', rujukan_min: 0.6, rujukan_max: 1.2, kritis_min: null, kritis_max: 10 };
  assert.equal(hitungFlag(kreatinin, '1,5'), 'H');
  assert.equal(hitungFlag(kreatinin, '1.5'), 'H'); // titik tanpa pola ribuan tetap desimal
  assert.equal(hitungFlag(kreatinin, '0,9'), 'N');
  const glukosa = { tipe_hasil: 'ANGKA', rujukan_min: 70, rujukan_max: 140, kritis_min: 40, kritis_max: 2000 };
  assert.equal(hitungFlag(glukosa, '1.250,5'), 'H'); // dulu NaN → "A"
  assert.equal(hitungFlag(glukosa, 'abc'), 'A');
});


test('nilai rujukan lab ditulis dengan koma desimal (format Indonesia)', () => {
  assert.equal(teksRujukan({ tipe_hasil: 'ANGKA', rujukan_min: 12, rujukan_max: 17.5 }), '12 - 17,5');
  assert.equal(teksRujukan({ tipe_hasil: 'ANGKA', rujukan_min: null, rujukan_max: 0.5 }), '< 0,5');
});

test('validasi expertise radiologi/PA/endoskopi khusus dokter; lab & mikro boleh analis', () => {
  const radiografer = { nakesId: 22, nakesProfesi: 'RADIOGRAFER' };
  const analis = { nakesId: 21, nakesProfesi: 'ANALIS' };
  const dokter = { nakesId: 11, nakesProfesi: 'DOKTER_SPESIALIS' };
  const admin = { nakesId: null };
  assert.equal(bolehValidasiJenis('RADIOLOGI', radiografer), false);
  assert.equal(bolehValidasiJenis('ENDOSKOPI', radiografer), false);
  assert.equal(bolehValidasiJenis('PA', analis), false);
  assert.equal(bolehValidasiJenis('RADIOLOGI', dokter), true);
  assert.equal(bolehValidasiJenis('LAB', analis), true);
  assert.equal(bolehValidasiJenis('MIKRO', analis), true);
  assert.equal(bolehValidasiJenis('RADIOLOGI', admin), true);
});

test('telaah resep khusus apoteker (TTK tidak boleh)', () => {
  assert.equal(bolehTelaah({ nakesId: 20, nakesProfesi: 'TTK' }), false);
  assert.equal(bolehTelaah({ nakesId: 6, nakesProfesi: 'APOTEKER' }), true);
  assert.equal(bolehTelaah({ nakesId: null }), true);
});

test('PA tidak bisa divalidasi tanpa kesimpulan/diagnosis histopatologi', opts, async () => {
  await ready();
  const kid = await kunjunganBaru();
  const unitPa = (await queryOne("SELECT id FROM unit WHERE jenis = 'PA' AND deleted_at IS NULL ORDER BY id LIMIT 1"))?.id;
  const lay = (await queryOne("SELECT id FROM layanan WHERE kategori = 'PA' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1"))?.id;
  if (!unitPa || !lay) return;
  let r = await call('POST', '/penunjang/order', { kunjungan_id: kid, jenis: 'PA', unit_tujuan_id: unitPa, diagnosa_klinis: 'Benjolan payudara', items: [lay] });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const o = r.json.data;
  assert.equal((await call('POST', `/penunjang/order/${o.id}/terima`)).status, 200);
  // Hasil PA baru boleh diisi setelah spesimen dicatat diterima (sampel.js).
  assert.equal((await call('POST', `/penunjang/order/${o.id}/sampel`)).status, 200);
  const item = o.items[0];
  r = await call('PUT', `/penunjang/order/${o.id}/hasil-pa`, { items: [{ order_item_id: item.id, mikroskopis: '<p>Proliferasi sel duktus atipik</p>' }] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await call('POST', `/penunjang/order/${o.id}/validasi`);
  assert.equal(r.status, 409, 'tanpa kesimpulan ditolak');
  assert.match(r.json.error.message, /Kesimpulan/);
  r = await call('PUT', `/penunjang/order/${o.id}/hasil-pa`, { items: [{ order_item_id: item.id, mikroskopis: '<p>Proliferasi sel duktus atipik</p>', kesimpulan: 'Fibroadenoma mammae' }] });
  assert.equal(r.status, 200);
  r = await call('POST', `/penunjang/order/${o.id}/validasi`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
});

test('ekspor order penunjang menerima daftar status tab worklist; ekspor resep menerima filter jenis', opts, async () => {
  await ready();
  const ex = (path) => fetch(`${base}${path}`, { headers: { Cookie: cookie, 'X-Requested-With': 'simrs' } });
  let r = await ex('/ekspor/order-penunjang?format=csv&jenis=LAB&status=DITERIMA,SAMPEL_DIAMBIL,DIPROSES');
  assert.equal(r.status, 200, await r.clone().text());
  const teks = await r.text();
  for (const baris of teks.split(/\r?\n/).slice(1).filter((x) => x.trim())) assert.match(baris, /DITERIMA|SAMPEL_DIAMBIL|DIPROSES/);
  r = await ex('/ekspor/resep?format=csv&jenis=BEBAS');
  assert.equal(r.status, 200, await r.clone().text());
  for (const baris of (await r.text()).split(/\r?\n/).slice(1).filter((x) => x.trim())) assert.match(baris, /BEBAS/);
});

test('lapor nilai kritis pada menit yang sama dengan waktu order diterima (presisi menit form)', opts, async () => {
  await ready();
  const kid = await kunjunganBaru();
  const unitLab = (await queryOne("SELECT id FROM unit WHERE jenis = 'LAB' AND deleted_at IS NULL ORDER BY id LIMIT 1"))?.id;
  const p = await queryOne(
    `SELECT p.id, p.layanan_id, p.kritis_max FROM lab_parameter p JOIN layanan l ON l.id = p.layanan_id
      WHERE p.aktif = 1 AND p.kritis_max IS NOT NULL AND l.aktif = 1 AND l.deleted_at IS NULL ORDER BY p.id LIMIT 1`,
  );
  if (!unitLab || !p) return;
  let r = await call('POST', '/penunjang/order', { kunjungan_id: kid, jenis: 'LAB', unit_tujuan_id: unitLab, diagnosa_klinis: 'Uji menit lapor', items: [p.layanan_id] });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const o = r.json.data;
  await call('POST', `/penunjang/order/${o.id}/terima`);
  await call('POST', `/penunjang/order/${o.id}/sampel`); // hasil manual wajib setelah sampel dicatat
  const item = o.items[0];
  r = await call('PUT', `/penunjang/order/${o.id}/hasil-lab`, { hasil: [{ order_item_id: item.id, parameter_id: p.id, nilai: String(Number(p.kritis_max) + 1).replace('.', ',') }] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  // Paksa waktu order berdetik :59 lalu laporkan pada menit yang sama (detik :00) seperti isian form.
  await query("UPDATE order_penunjang SET waktu_order = DATE_FORMAT(NOW() - INTERVAL 2 MINUTE, '%Y-%m-%d %H:%i:59') WHERE id = ?", [o.id]);
  const wo = (await queryOne('SELECT waktu_order FROM order_penunjang WHERE id = ?', [o.id])).waktu_order;
  r = await call('POST', `/penunjang/order/${o.id}/lapor-kritis`, { penerima: 'dr. Uji', media: 'TELEPON', baca_ulang: true, waktu: `${String(wo).slice(0, 16)}` });
  assert.equal(r.status, 200, JSON.stringify(r.json));
});
