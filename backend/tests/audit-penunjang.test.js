/**
 * Uji regresi audit domain PENUNJANG (lab nilai kritis, worklist, paket, alat).
 *
 *  1. Nilai kritis baru setelah pelaporan tercatat → pelaporan direset & validasi ditolak
 *     sampai dilaporkan ulang (SKP 2). Simpan ulang nilai kritis yang SAMA tidak mereset.
 *  2. Worklist ?status="," tidak lagi galat SQL (IN ()).
 *  3. Paket: pemeriksaan penunjang dalam paket wajib qty 1 (order tidak mengenal qty).
 *  4. Alat: filter pemeliharaan/kalibrasi jatuh tempo dihitung di SQL → total & paginasi benar;
 *     kalibrasi terakhir TIDAK_LAIK tetap dianggap jatuh tempo walau ada sertifikat LAIK lama.
 *
 *   DB_PORT=3307 DB_NAME=<db uji> node --test tests/audit-penunjang.test.js
 * Dilewati bila DB tidak terjangkau atau DB_PORT=3306 (database kerja).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne("SELECT id FROM pengguna WHERE username = 'admin'");
    await queryOne("SELECT id FROM unit WHERE jenis = 'LAB' LIMIT 1");
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) tidak tersedia' };

const T = Date.now().toString(36).slice(-6).toUpperCase();
const ids = { pasien: [], kunjungan: [], alat: [], paket: [] };
let server;
let base;
let cookie;
let siap = null;

async function setup() {
  const { createApp } = await import('../src/app.js');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  ids.penjamin = (await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'")).id;
  ids.unitRi = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'Ruang Uji Audit Penunjang', 'RAWAT_INAP')", [`UJIAP${T}`])).insertId;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}
const ready = () => (siap ??= setup());

const call = (method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    json: await r.json(),
  }));
async function ok(method, path, body) {
  const r = await call(method, path, body);
  assert.ok(r.status < 300, `${method} ${path} → ${r.status} ${JSON.stringify(r.json?.error ?? r.json)}`);
  return r.json;
}

async function kunjunganBaru() {
  const pasienId = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, 'PASIEN UJI AUDIT PENUNJANG', 'L', '1975-01-01')", [`AP${T}${ids.pasien.length}`])).insertId;
  ids.pasien.push(pasienId);
  const kid = (await query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, 'RI', ?, ?, 'DILAYANI', NOW() - INTERVAL 1 HOUR)",
    [`UJIAP-${T}-${ids.kunjungan.length}`, pasienId, ids.unitRi, ids.penjamin],
  )).insertId;
  ids.kunjungan.push(kid);
  return kid;
}

after(async () => {
  try {
    if (dbOk && ids.unitRi) {
      const kids = ids.kunjungan.length ? ids.kunjungan : [0];
      await query('DELETE FROM order_penunjang WHERE kunjungan_id IN (?)', [kids]);
      await query('DELETE ti FROM tagihan_item ti JOIN tagihan t ON t.id = ti.tagihan_id WHERE t.kunjungan_id IN (?)', [kids]);
      await query('DELETE FROM tagihan WHERE kunjungan_id IN (?)', [kids]);
      await query('DELETE FROM tindakan WHERE kunjungan_id IN (?)', [kids]);
      await query('DELETE FROM akses_rm_log WHERE kunjungan_id IN (?) OR pasien_id IN (?)', [kids, ids.pasien.length ? ids.pasien : [0]]);
      await query('DELETE FROM kunjungan WHERE id IN (?)', [kids]);
      await query('DELETE FROM pasien WHERE id IN (?)', [ids.pasien.length ? ids.pasien : [0]]);
      await query('DELETE FROM unit WHERE id = ?', [ids.unitRi]);
    }
    if (dbOk && ids.alat.length) {
      await query('DELETE FROM alat_kalibrasi WHERE alat_id IN (?)', [ids.alat]);
      await query('DELETE FROM alat_pemeliharaan WHERE alat_id IN (?)', [ids.alat]);
      await query('DELETE FROM alat WHERE id IN (?)', [ids.alat]);
    }
    if (dbOk && ids.paket.length) await query('DELETE FROM paket_layanan WHERE id IN (?)', [ids.paket]);
  } finally {
    server?.close();
    await pool.end();
  }
});

// ---------------------------------------------------------------------------------
test('Lab: nilai kritis baru setelah dilaporkan → wajib lapor ulang sebelum validasi', opts, async () => {
  await ready();
  const kid = await kunjunganBaru();
  const unitLab = (await queryOne("SELECT id FROM unit WHERE jenis = 'LAB' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1")).id;
  // Pemeriksaan dengan ≥ 2 parameter berbatas kritis atas (mis. elektrolit Na/K/Cl).
  const lay = await queryOne(
    `SELECT l.id FROM layanan l JOIN lab_parameter p ON p.layanan_id = l.id AND p.aktif = 1
      WHERE l.kategori = 'LAB' AND l.aktif = 1 AND l.deleted_at IS NULL AND p.kritis_max IS NOT NULL
      GROUP BY l.id HAVING COUNT(*) >= 2 ORDER BY l.id LIMIT 1`,
  );
  assert.ok(lay, 'butuh layanan lab dengan ≥ 2 parameter berbatas kritis');

  const o = (await ok('POST', '/penunjang/order', { kunjungan_id: kid, jenis: 'LAB', unit_tujuan_id: unitLab, diagnosa_klinis: 'Uji audit nilai kritis', items: [lay.id] })).data;
  await ok('POST', `/penunjang/order/${o.id}/terima`);
  await ok('POST', `/penunjang/order/${o.id}/sampel`);
  const item = o.items[0];
  const [p1, p2] = item.parameter.filter((p) => p.kritis_max != null);
  const kritis1 = String(Number(p1.kritis_max) + 1);
  const kritis2 = String(Number(p2.kritis_max) + 1);

  let r = (await ok('PUT', `/penunjang/order/${o.id}/hasil-lab`, { hasil: [{ order_item_id: item.id, parameter_id: p1.id, nilai: kritis1 }] })).data;
  assert.equal(r.kritis.length, 1);
  let v = await call('POST', `/penunjang/order/${o.id}/validasi`);
  assert.equal(v.status, 409, 'validasi sebelum lapor kritis ditolak');

  const lapor = { penerima: 'dr. Uji (DPJP)', media: 'TELEPON', baca_ulang: true };
  await ok('POST', `/penunjang/order/${o.id}/lapor-kritis`, lapor);

  // Simpan ulang nilai kritis yang SAMA → pelaporan tetap berlaku.
  r = (await ok('PUT', `/penunjang/order/${o.id}/hasil-lab`, { hasil: [{ order_item_id: item.id, parameter_id: p1.id, nilai: kritis1 }] })).data;
  assert.ok(r.kritis_lapor_at, 'nilai kritis tidak berubah → laporan tidak direset');

  // Nilai kritis BARU pada parameter lain → laporan direset.
  r = (await ok('PUT', `/penunjang/order/${o.id}/hasil-lab`, { hasil: [{ order_item_id: item.id, parameter_id: p2.id, nilai: kritis2 }] })).data;
  assert.equal(r.kritis_lapor_at, null, 'nilai kritis baru → pelaporan wajib diulang');
  v = await call('POST', `/penunjang/order/${o.id}/validasi`);
  assert.equal(v.status, 409);
  assert.match(v.json.error.message, /KRITIS/);

  await ok('POST', `/penunjang/order/${o.id}/lapor-kritis`, lapor);
  const fin = (await ok('POST', `/penunjang/order/${o.id}/validasi`)).data;
  assert.equal(fin.status, 'SELESAI');
});

test('Worklist: status="," tidak menyebabkan galat SQL', opts, async () => {
  await ready();
  const r = await call('GET', '/penunjang/order?jenis=LAB&status=,');
  assert.equal(r.status, 200, JSON.stringify(r.json));
});

test('Paket: pemeriksaan penunjang wajib qty 1; layanan lain boleh > 1', opts, async () => {
  await ready();
  const lab = (await queryOne("SELECT id FROM layanan WHERE kategori = 'LAB' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1")).id;
  const lain = await queryOne("SELECT id FROM layanan WHERE kategori NOT IN ('LAB','RADIOLOGI','PA','MIKRO','ENDOSKOPI') AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1");
  const salah = await call('POST', '/paket', { kode: `UJIAP-${T}`, nama: 'Paket Uji Audit', items: [{ layanan_id: lab, qty: 2 }] });
  assert.equal(salah.status, 400, JSON.stringify(salah.json));
  assert.match(salah.json.error.message, /harus 1/);
  const items = [{ layanan_id: lab, qty: 1 }, ...(lain ? [{ layanan_id: lain.id, qty: 2 }] : [])];
  const p = (await ok('POST', '/paket', { kode: `UJIAP-${T}`, nama: 'Paket Uji Audit', items })).data;
  ids.paket.push(p.id);
  assert.equal(p.items.length, items.length);
});

test('Alat: filter jatuh tempo pemeliharaan & kalibrasi konsisten dengan total/paginasi', opts, async () => {
  await ready();
  const buat = async (suffix, extra) => {
    const a = (await ok('POST', '/alat', { kode: `UJIAP${T}${suffix}`, nama: `Alat Uji Audit ${suffix}`, ...extra })).data;
    ids.alat.push(a.id);
    return a;
  };
  // 2 alat terlambat pemeliharaan, 1 tidak.
  await buat('A', { interval_pemeliharaan_hari: 30, tanggal_perolehan: '2020-01-01' });
  await buat('B', { interval_pemeliharaan_hari: 30, tanggal_perolehan: '2020-01-01' });
  await buat('C', { interval_pemeliharaan_hari: 365, tanggal_perolehan: new Date().toISOString().slice(0, 10) });
  const r = await ok('GET', `/alat?q=UJIAP${T}&pemeliharaan=jatuh_tempo&limit=1`);
  assert.equal(r.meta.total, 2, 'total hanya alat yang jatuh tempo');
  assert.equal(r.data.length, 1);
  assert.ok(['TERLAMBAT', 'SEGERA'].includes(r.data[0].pemeliharaan.status));

  // Kalibrasi: LAIK lama (masih berlaku) lalu kalibrasi terbaru TIDAK_LAIK → tetap jatuh tempo.
  const k = await buat('K', { wajib_kalibrasi: true });
  await ok('POST', `/alat/${k.id}/kalibrasi`, { tanggal: '2026-01-10', lembaga: 'LPFK Uji', berlaku_sampai: '2030-01-09', hasil: 'LAIK' });
  let kal = await ok('GET', `/alat?q=UJIAP${T}K&kalibrasi=jatuh_tempo`);
  assert.equal(kal.meta.total, 0);
  await ok('POST', `/alat/${k.id}/kalibrasi`, { tanggal: '2026-02-10', lembaga: 'LPFK Uji', berlaku_sampai: '2027-02-09', hasil: 'TIDAK_LAIK' });
  kal = await ok('GET', `/alat?q=UJIAP${T}K&kalibrasi=jatuh_tempo`);
  assert.equal(kal.meta.total, 1);
  assert.equal(kal.data[0].kalibrasi.status, 'TIDAK_LAIK');
});
