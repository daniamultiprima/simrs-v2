/**
 * Uji regresi QA RONDE 3 (frontend) area PENUNJANG & FARMASI.
 * Setiap uji mewakili bug yang ditemukan saat menguji lewat UI.
 *
 *   DB_PORT=3307 DB_NAME=<db uji> node --test tests/qa3-penunjang-farmasi.test.js
 * Uji yang butuh DB dilewati bila DB tidak terjangkau atau DB_PORT=3306 (database kerja).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { angkaHasil, cekNilaiAngka, hitungFlag } = await import('../src/modules/penunjang/penunjang.service.js');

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
const ids = { unit: [], barang: [], pasien: [], kunjungan: [], order: [], layanan: [], param: [], armada: [] };

let server;
let base;
let siap = null;
async function setup() {
  const { createApp } = await import('../src/app.js');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}
const ready = () => (siap ??= setup());
const adminCookie = async () => {
  const u = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  return `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
};
const call = async (method, path, body) => {
  const r = await fetch(`${base}${path}`, { method, headers: { Cookie: await adminCookie(), 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const fmtWaktu = (d) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

after(async () => {
  const hapus = async (sql, p) => {
    try {
      await query(sql, p);
    } catch {
      /* data uji yang masih dirujuk dibiarkan */
    }
  };
  try {
    if (dbOk) {
      if (ids.order.length) {
        await hapus('DELETE h FROM hasil_lab h JOIN order_penunjang_item oi ON oi.id = h.order_item_id WHERE oi.order_id IN (?)', [ids.order]);
        await hapus('DELETE FROM order_penunjang_item WHERE order_id IN (?)', [ids.order]);
        await hapus('DELETE FROM order_penunjang WHERE id IN (?)', [ids.order]);
      }
      if (ids.param.length) await hapus('DELETE FROM lab_parameter WHERE id IN (?)', [ids.param]);
      if (ids.layanan.length) await hapus('DELETE FROM layanan WHERE id IN (?)', [ids.layanan]);
      if (ids.kunjungan.length) {
        await hapus('DELETE FROM akses_rm_log WHERE kunjungan_id IN (?)', [ids.kunjungan]);
        await hapus('DELETE FROM kunjungan WHERE id IN (?)', [ids.kunjungan]);
      }
      if (ids.pasien.length) await hapus('DELETE FROM pasien WHERE id IN (?)', [ids.pasien]);
      if (ids.barang.length) {
        await hapus('DELETE FROM stok_mutasi WHERE barang_id IN (?)', [ids.barang]);
        await hapus('DELETE FROM stok WHERE barang_id IN (?)', [ids.barang]);
        await hapus('DELETE i FROM penerimaan_barang_item i WHERE i.barang_id IN (?)', [ids.barang]);
        await hapus('DELETE p FROM penerimaan_barang p LEFT JOIN penerimaan_barang_item i ON i.penerimaan_id = p.id WHERE p.depo_id IN (?) AND i.id IS NULL', [ids.unit.length ? ids.unit : [0]]);
        await hapus('DELETE FROM barang WHERE id IN (?)', [ids.barang]);
      }
      if (ids.armada.length) await hapus('DELETE FROM ambulans_armada WHERE id IN (?)', [ids.armada]);
      // Satu per satu: satu unit yang masih dirujuk tidak boleh menggagalkan penghapusan unit lain.
      for (const u of ids.unit) await hapus('DELETE FROM unit WHERE id = ?', [u]);
    }
  } finally {
    server?.close();
    await pool.end();
  }
});

// ---------------------------------------------------------------------------------------------
// Laboratorium
// ---------------------------------------------------------------------------------------------
const PARAM = { nama: 'Leukosit', tipe_hasil: 'ANGKA', rujukan_min: 4, rujukan_max: 11, kritis_min: 2, kritis_max: 30 };

test('hasil lab ANGKA: teks bebas & negatif ditolak untuk isian manual; batas deteksi "<0,5" diterima', () => {
  assert.match(cekNilaiAngka(PARAM, 'abc'), /harus berupa angka/);
  assert.match(cekNilaiAngka(PARAM, '-3'), /tidak boleh negatif/);
  assert.equal(cekNilaiAngka(PARAM, '7,5'), null);
  assert.equal(cekNilaiAngka(PARAM, '<0,5'), null);
  assert.equal(cekNilaiAngka(PARAM, '> 1.000'), null);
  // Parameter dengan rentang negatif (mis. Base Excess) tetap boleh negatif.
  assert.equal(cekNilaiAngka({ ...PARAM, nama: 'Base Excess', rujukan_min: -2, rujukan_max: 2, kritis_min: null }, '-3'), null);
  // Parameter TEKS tidak dicek angka.
  assert.equal(cekNilaiAngka({ nama: 'Golongan darah', tipe_hasil: 'TEKS' }, 'A'), null);
  assert.equal(angkaHasil('<0,5'), 0.5);
  assert.equal(hitungFlag(PARAM, '<1'), 'LL');
  assert.equal(hitungFlag(PARAM, '>40'), 'HH');
});

test('PUT /penunjang/order/:id/hasil-lab: nilai bukan angka / negatif → 400, tidak tersimpan', opts, async () => {
  await ready();
  const unitPoli = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'Poli Uji R3', 'POLI')", [`Q3P${T}`])).insertId;
  const unitLab = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'Lab Uji R3', 'LAB')", [`Q3L${T}`])).insertId;
  ids.unit.push(unitPoli, unitLab);
  const layanan = (await query("INSERT INTO layanan (kode, nama, kategori) VALUES (?, 'Leukosit Uji R3', 'LAB')", [`Q3LY${T}`])).insertId;
  ids.layanan.push(layanan);
  const param = (await query("INSERT INTO lab_parameter (layanan_id, kode, nama, satuan, tipe_hasil, rujukan_min, rujukan_max, kritis_min, kritis_max) VALUES (?, 'LEU', 'Leukosit', '10³/µL', 'ANGKA', 4, 11, 2, 30)", [layanan])).insertId;
  ids.param.push(param);
  const penjamin = (await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'")).id;
  const pasien = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, 'PASIEN UJI R3', 'L', '1980-01-01')", [`Q3${T}`])).insertId;
  ids.pasien.push(pasien);
  const kid = (await query("INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, 'RJ', ?, ?, 'DILAYANI', NOW())", [`Q3-${T}`, pasien, unitPoli, penjamin])).insertId;
  ids.kunjungan.push(kid);
  const order = (await query("INSERT INTO order_penunjang (no_order, kunjungan_id, jenis, unit_tujuan_id, waktu_order, status) VALUES (?, ?, 'LAB', ?, NOW(), 'SAMPEL_DIAMBIL')", [`Q3LAB-${T}`, kid, unitLab])).insertId;
  ids.order.push(order);
  const item = (await query('INSERT INTO order_penunjang_item (order_id, layanan_id, tarif) VALUES (?, ?, 0)', [order, layanan])).insertId;

  for (const nilai of ['abc', '-3']) {
    const r = await call('PUT', `/penunjang/order/${order}/hasil-lab`, { hasil: [{ order_item_id: item, parameter_id: param, nilai }] });
    assert.equal(r.status, 400, `${nilai}: ${JSON.stringify(r.json)}`);
  }
  assert.equal((await queryOne('SELECT COUNT(*) AS n FROM hasil_lab WHERE order_item_id = ?', [item])).n, 0);
  const ok = await call('PUT', `/penunjang/order/${order}/hasil-lab`, { hasil: [{ order_item_id: item, parameter_id: param, nilai: '1,5' }] });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal((await queryOne('SELECT flag FROM hasil_lab WHERE order_item_id = ?', [item])).flag, 'LL');
});

// ---------------------------------------------------------------------------------------------
// Stok farmasi
// ---------------------------------------------------------------------------------------------
test('POST /farmasi/stok/penerimaan: obat tanpa tanggal kedaluwarsa → 422; alkes tanpa ED tetap boleh', opts, async () => {
  await ready();
  const depo = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'Depo Uji R3', 'FARMASI')", [`Q3D${T}`])).insertId;
  ids.unit.push(depo);
  const obat = (await query("INSERT INTO barang (kode, nama, jenis, satuan, golongan, harga_beli, harga_jual) VALUES (?, ?, 'OBAT', 'Tablet', 'BEBAS', 100, 150)", [`Q3O${T}`, `Obat Uji R3 ${T}`])).insertId;
  const alkes = (await query("INSERT INTO barang (kode, nama, jenis, satuan, harga_beli, harga_jual) VALUES (?, ?, 'ALKES', 'Pcs', 100, 150)", [`Q3A${T}`, `Alkes Uji R3 ${T}`])).insertId;
  ids.barang.push(obat, alkes);
  const tanggal = (await queryOne("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS d")).d;

  const r = await call('POST', '/farmasi/stok/penerimaan', { depo_id: depo, tanggal, items: [{ barang_id: obat, no_batch: 'R3-1', qty: 10, harga_beli: 100 }] });
  assert.equal(r.status, 422, JSON.stringify(r.json));
  assert.ok(r.json.error.details['items.0.expired_at']);
  assert.equal((await queryOne('SELECT COUNT(*) AS n FROM stok WHERE barang_id = ?', [obat])).n, 0);

  const ok = await call('POST', '/farmasi/stok/penerimaan', { depo_id: depo, tanggal, items: [{ barang_id: alkes, no_batch: 'R3-A', qty: 5, harga_beli: 100 }] });
  assert.equal(ok.status, 201, JSON.stringify(ok.json));
  // Batch obat yang sudah tercatat ber-ED: penerimaan berikutnya tanpa isian ED memakai ED yang ada.
  const p1 = await call('POST', '/farmasi/stok/penerimaan', { depo_id: depo, tanggal, items: [{ barang_id: obat, no_batch: 'R3-1', expired_at: '2030-01-31', qty: 10, harga_beli: 100 }] });
  assert.equal(p1.status, 201, JSON.stringify(p1.json));
  const p2 = await call('POST', '/farmasi/stok/penerimaan', { depo_id: depo, tanggal, items: [{ barang_id: obat, no_batch: 'R3-1', qty: 5, harga_beli: 100 }] });
  assert.equal(p2.status, 201, JSON.stringify(p2.json));
  const s = await queryOne("SELECT qty, DATE_FORMAT(expired_at, '%Y-%m-%d') AS ed FROM stok WHERE barang_id = ? AND unit_id = ? AND no_batch = 'R3-1'", [obat, depo]);
  assert.equal(Number(s.qty), 15);
  assert.equal(s.ed, '2030-01-31');
});

// ---------------------------------------------------------------------------------------------
// Bank darah, ambulans, MESO — tanggal mustahil
// ---------------------------------------------------------------------------------------------
test('Bank darah: waktu diperlukan sudah lewat → 422; kantong dengan tanggal aftap di masa depan → 400', opts, async () => {
  await ready();
  const lalu = await call('POST', '/bank-darah/permintaan', { kunjungan_id: 1, komponen_id: 1, jumlah_kantong: 1, indikasi: 'Uji', diperlukan_at: '2020-01-01 10:00' });
  assert.equal(lalu.status, 422, JSON.stringify(lalu.json));
  assert.ok(lalu.json.error.details.diperlukan_at);
  const hb = await call('POST', '/bank-darah/permintaan', { kunjungan_id: 1, komponen_id: 1, jumlah_kantong: 1, indikasi: 'Uji', hb: -1 });
  assert.equal(hb.json.error.details.hb, 'Minimal 0');

  const komp = await queryOne('SELECT id FROM darah_komponen WHERE aktif = 1 LIMIT 1');
  if (!komp) return;
  const besok = new Date(Date.now() + 2 * 864e5);
  const tgl = `${besok.getFullYear()}-${String(besok.getMonth() + 1).padStart(2, '0')}-${String(besok.getDate()).padStart(2, '0')}`;
  const no = `Q3K${T}`;
  const r = await call('POST', '/bank-darah/kantong/terima', { sumber: 'UTD Uji', kantong: [{ no_kantong: no, komponen_id: komp.id, golongan: 'O', rhesus: '+', tgl_aftap: tgl, tgl_kedaluwarsa: tgl, lolos_imltd: true }] });
  assert.equal(r.status, 400, JSON.stringify(r.json));
  assert.match(r.json.error.message, /aftap/);
  assert.equal((await queryOne('SELECT COUNT(*) AS n FROM darah_kantong WHERE no_kantong = ?', [no])).n, 0);
});

test('Ambulans: waktu diminta > 24 jam lalu → 422; tahun armada melebihi tahun depan → 422', opts, async () => {
  await ready();
  const dasar = { jenis: 'LAINNYA', nama_penumpang: 'Uji R3', alamat_jemput: 'A', alamat_tujuan: 'B' };
  const r = await call('POST', '/ambulans/order', { ...dasar, waktu_diminta: fmtWaktu(new Date(Date.now() - 3 * 864e5)) });
  assert.equal(r.status, 422, JSON.stringify(r.json));
  assert.ok(r.json.error.details.waktu_diminta);
  const a = await call('POST', '/ambulans/armada', { kode: `Q3${T}`, no_polisi: `BK ${T.slice(0, 4)} Q`, nama: 'Armada Uji R3', jenis: 'TRANSPORT', tahun: new Date().getFullYear() + 5 });
  assert.equal(a.status, 422, JSON.stringify(a.json));
  assert.ok(a.json.error.details.tahun);
  const ok = await call('POST', '/ambulans/armada', { kode: `Q3${T}`, no_polisi: `BK ${T.slice(0, 4)} Q`, nama: 'Armada Uji R3', jenis: 'TRANSPORT', tahun: new Date().getFullYear() });
  assert.equal(ok.status, 201, JSON.stringify(ok.json));
  ids.armada.push(ok.json.data.id);
});

test('MESO: tanggal akhir pemberian obat sebelum tanggal mula → 422', opts, async () => {
  await ready();
  const r = await call('POST', '/farmasi-klinis/meso', {
    pasien_id: 1,
    manifestasi: 'Ruam',
    tanggal_mula: '2026-01-10',
    obat: [{ nama: 'Obat X', dicurigai: true, tanggal_mula: '2026-01-05', tanggal_akhir: '2026-01-01' }],
  });
  assert.equal(r.status, 422, JSON.stringify(r.json));
  assert.ok(r.json.error.details['obat.0.tanggal_akhir']);
});

test('PPRA/MESO/PTO: alasan batal/hapus minimal 3 karakter (konsisten dengan modul lain)', opts, async () => {
  await ready();
  for (const [m, p] of [['POST', '/farmasi-klinis/ppra/permintaan/999999999/batal'], ['POST', '/farmasi-klinis/meso/999999999/batal'], ['DELETE', '/farmasi-klinis/pto/999999999']]) {
    const r = await call(m, p, { alasan: 'ab' });
    assert.equal(r.status, 422, `${p}: ${JSON.stringify(r.json)}`);
    assert.equal(r.json.error.details.alasan, 'Alasan minimal 3 karakter');
  }
});
