/**
 * Uji regresi QA RONDE 2 (frontend) area PENUNJANG, FARMASI, LOGISTIK.
 * Setiap uji mewakili bug yang ditemukan saat menguji lewat UI.
 *
 *   DB_PORT=3307 DB_NAME=<db uji> node --test tests/qa2-penunjang-farmasi.test.js
 * Uji yang butuh DB dilewati bila DB tidak terjangkau atau DB_PORT=3306 (database kerja).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { masukBatch, assertEdBatchKonsisten } = await import('../src/modules/farmasi/stok.service.js');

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
const ids = { depo: [], unit: [], barang: [], pengguna: [], resep: [], kunjungan: [], pasien: [], order: [] };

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
const tokenUntuk = async (id) => {
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [id]);
  return `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
};
const call = async (cookie, method, path, body) => {
  const r = await fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const adminCookie = async () => tokenUntuk((await queryOne("SELECT id FROM pengguna WHERE username = 'admin'")).id);

async function depoBaru(nama) {
  const id = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, 'FARMASI')", [`Q2${T}${ids.depo.length}`, `${nama} ${T}`])).insertId;
  ids.depo.push(id);
  return id;
}
async function barangBaru(jenis = 'OBAT', golongan = 'BEBAS') {
  const id = (await query("INSERT INTO barang (kode, nama, jenis, satuan, golongan, harga_beli, harga_jual) VALUES (?, ?, ?, 'Tablet', ?, 1000, 1500)", [`Q2B${T}${ids.barang.length}`, `Obat Uji R2 ${T} ${ids.barang.length}`, jenis, golongan])).insertId;
  ids.barang.push(id);
  return id;
}
/** Pengguna uji berperan `peranKode` dengan unit kerja tertentu. */
async function penggunaBaru(peranKode, unitIds, izinTambah = []) {
  const peran = await queryOne('SELECT id FROM peran WHERE kode = ?', [peranKode]);
  const id = (await query(
    "INSERT INTO pengguna (username, nama, password_hash, peran_id, unit_ids, izin_tambah) VALUES (?, ?, 'x', ?, ?, ?)",
    [`q2.${peranKode.toLowerCase()}.${T}${ids.pengguna.length}`.slice(0, 50), `Uji R2 ${peranKode}`, peran.id, JSON.stringify(unitIds), JSON.stringify(izinTambah)],
  )).insertId;
  ids.pengguna.push(id);
  return id;
}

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
      await new Promise((r) => setTimeout(r, 800)); // tunggu posting jurnal async selesai
      const b = ids.barang.length ? ids.barang : [0];
      const d = ids.depo.length ? ids.depo : [0];
      const rs = ids.resep.length ? ids.resep : [0];
      const mut = (await query('SELECT id FROM stok_mutasi WHERE barang_id IN (?)', [b])).map((r) => r.id);
      const jur = (await query("SELECT id FROM jurnal WHERE (ref_tipe = 'resep' AND ref_id IN (?)) OR (ref_tipe = 'stok_mutasi' AND ref_id IN (?))", [rs, mut.length ? mut : [0]])).map((r) => r.id);
      if (jur.length) {
        await hapus('DELETE FROM jurnal_detail WHERE jurnal_id IN (?)', [jur]);
        await hapus('DELETE FROM jurnal WHERE id IN (?)', [jur]);
      }
      if (mut.length) await hapus('DELETE FROM akuntansi_stok_jurnal WHERE mutasi_id IN (?)', [mut]);
      await hapus('DELETE ti FROM tagihan_item ti JOIN tagihan t ON t.id = ti.tagihan_id WHERE t.resep_id IN (?)', [rs]);
      await hapus('DELETE FROM tagihan WHERE resep_id IN (?)', [rs]);
      await hapus('DELETE FROM resep_item WHERE resep_id IN (?)', [rs]);
      await hapus('DELETE FROM resep WHERE id IN (?)', [rs]);
      await hapus('DELETE FROM antrean WHERE unit_id IN (?)', [d]);
      await hapus('DELETE FROM stok_mutasi WHERE barang_id IN (?)', [b]);
      await hapus('DELETE FROM stok WHERE barang_id IN (?)', [b]);
      if (ids.order.length) await hapus('DELETE FROM order_penunjang WHERE id IN (?)', [ids.order]);
      if (ids.kunjungan.length) {
        await hapus('DELETE FROM akses_rm_log WHERE kunjungan_id IN (?)', [ids.kunjungan]);
        await hapus('DELETE FROM kunjungan WHERE id IN (?)', [ids.kunjungan]);
      }
      if (ids.pasien.length) await hapus('DELETE FROM pasien WHERE id IN (?)', [ids.pasien]);
      if (ids.pengguna.length) {
        await hapus('DELETE FROM audit_log WHERE pengguna_id IN (?)', [ids.pengguna]);
        await hapus('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
      }
      await hapus('DELETE FROM barang WHERE id IN (?)', [b]);
      await hapus('DELETE FROM unit WHERE id IN (?)', [[...d, ...(ids.unit.length ? ids.unit : [0])]]);
    }
  } finally {
    server?.close();
    await pool.end();
  }
});

/** Jalankan fn di transaksi yang SELALU di-rollback (tanpa event setelah commit). */
async function dalamRollback(fn) {
  const conn = await pool.getConnection();
  conn.__afterCommit = [];
  try {
    await conn.beginTransaction();
    return await fn(conn);
  } finally {
    await conn.rollback();
    conn.__afterCommit = null;
    conn.release();
  }
}

test('masukBatch: harga beli batch = rata-rata tertimbang (bukan harga baris terakhir); retur tanpa harga tidak mengubah harga', opts, async () => {
  const depo = await depoBaru('Depo Uji R2 Harga');
  const brg = await barangBaru();
  await dalamRollback(async (conn) => {
    await masukBatch(conn, { barangId: brg, unitId: depo, noBatch: 'R2-AVG', expiredAt: '2030-01-01', qty: 1500, hargaBeli: 12500.5 });
    await masukBatch(conn, { barangId: brg, unitId: depo, noBatch: 'R2-AVG', qty: 10, hargaBeli: 100 });
    let s = await queryOne('SELECT qty, harga_beli FROM stok WHERE barang_id = ? AND unit_id = ? AND no_batch = ?', [brg, depo, 'R2-AVG'], conn);
    assert.equal(Number(s.qty), 1510);
    // (1500 × 12.500,5 + 10 × 100) / 1510 = 12.418,38
    assert.equal(Number(s.harga_beli), 12418.38);
    await masukBatch(conn, { barangId: brg, unitId: depo, noBatch: 'R2-AVG', qty: 5, hargaBeli: 0, jenis: 'RETUR' });
    s = await queryOne('SELECT qty, harga_beli FROM stok WHERE barang_id = ? AND unit_id = ? AND no_batch = ?', [brg, depo, 'R2-AVG'], conn);
    assert.equal(Number(s.qty), 1515);
    assert.equal(Number(s.harga_beli), 12418.38);
  });
});

test('assertEdBatchKonsisten: batch sama dengan ED berbeda ditolak (dalam satu dokumen & terhadap stok yang ada)', opts, async () => {
  const depo = await depoBaru('Depo Uji R2 ED');
  const brg = await barangBaru();
  await dalamRollback(async (conn) => {
    await assert.rejects(
      assertEdBatchKonsisten(conn, depo, [
        { barang_id: brg, no_batch: 'R2-ED', expired_at: '2030-05-01' },
        { barang_id: brg, no_batch: 'R2-ED', expired_at: '2029-01-01' },
      ]),
      /kedaluwarsa berbeda/,
    );
    await masukBatch(conn, { barangId: brg, unitId: depo, noBatch: 'R2-ED', expiredAt: '2030-05-01', qty: 5, hargaBeli: 100 });
    await assert.rejects(assertEdBatchKonsisten(conn, depo, [{ barang_id: brg, no_batch: 'R2-ED', expired_at: '2029-01-01' }]), /sudah tercatat dengan kedaluwarsa 2030-05-01/);
    // ED sama / batch lain / tanpa ED → lolos
    await assertEdBatchKonsisten(conn, depo, [
      { barang_id: brg, no_batch: 'R2-ED', expired_at: '2030-05-01' },
      { barang_id: brg, no_batch: 'R2-ED2', expired_at: '2029-01-01' },
      { barang_id: brg, no_batch: 'R2-ED', expired_at: null },
    ]);
  });
});

test('POST /farmasi/stok/penerimaan: dua baris batch sama dengan ED berbeda → 409, stok tidak berubah', opts, async () => {
  await ready();
  const depo = await depoBaru('Depo Uji R2 Terima');
  const brg = await barangBaru();
  const r = await call(await adminCookie(), 'POST', '/farmasi/stok/penerimaan', {
    depo_id: depo,
    tanggal: new Date().toISOString().slice(0, 10),
    items: [
      { barang_id: brg, no_batch: 'R2-T1', expired_at: '2030-05-01', qty: 1500, harga_beli: 12500.5 },
      { barang_id: brg, no_batch: 'R2-T1', expired_at: '2029-01-01', qty: 10, harga_beli: 100 },
    ],
  });
  assert.equal(r.status, 409, JSON.stringify(r.json));
  assert.equal((await queryOne('SELECT COUNT(*) AS n FROM stok WHERE barang_id = ?', [brg])).n, 0);
});

test('Penjualan bebas diretur seluruhnya → tagihan kosong dibatalkan (tidak menggantung TERBUKA Rp 0 di kasir)', opts, async () => {
  await ready();
  const ck = await adminCookie();
  const depo = await depoBaru('Depo Uji R2 Bebas');
  const brg = await barangBaru();
  await query("INSERT INTO stok (barang_id, unit_id, no_batch, expired_at, qty, harga_beli) VALUES (?, ?, 'R2-BB', '2030-01-01', 50, 1000)", [brg, depo]);
  const c = await call(ck, 'POST', '/farmasi/penjualan-bebas', { depo_id: depo, nama_pembeli: 'Pembeli Uji R2', items: [{ barang_id: brg, qty: 2.5, signa: '3 x 1' }] });
  assert.equal(c.status, 201, JSON.stringify(c.json));
  const id = c.json.data.id;
  ids.resep.push(id);
  const ok = (r) => assert.ok(r.status < 300, JSON.stringify(r.json));
  ok(await call(ck, 'POST', `/farmasi/resep/${id}/telaah`, { telaah: { administratif: { a: true }, farmasetik: { a: true }, klinis: { a: true } } }));
  ok(await call(ck, 'POST', `/farmasi/resep/${id}/siapkan`, { items: [] }));
  ok(await call(ck, 'POST', `/farmasi/resep/${id}/serahkan`, { diterima_oleh: 'Pembeli', identitas_dicek: true, pio: true }));
  const item = await queryOne('SELECT id FROM resep_item WHERE resep_id = ?', [id]);
  // Retur sebagian → tagihan tetap TERBUKA.
  ok(await call(ck, 'POST', `/farmasi/resep/${id}/retur`, { items: [{ id: item.id, qty: 1 }] }));
  assert.equal((await queryOne('SELECT status FROM tagihan WHERE resep_id = ?', [id])).status, 'TERBUKA');
  // Sisa diretur → tagihan BATAL, stok kembali utuh.
  ok(await call(ck, 'POST', `/farmasi/resep/${id}/retur`, { items: [{ id: item.id, qty: 1.5 }] }));
  const t = await queryOne('SELECT status, total FROM tagihan WHERE resep_id = ?', [id]);
  assert.equal(t.status, 'BATAL');
  assert.equal(Number((await queryOne('SELECT qty FROM stok WHERE barang_id = ? AND unit_id = ?', [brg, depo])).qty), 50);
});

test('Batas depo farmasi juga berlaku di jalur Logistik (stok/batch/kartu gudang, pemakaian) — unit non-farmasi tidak terpengaruh', opts, async () => {
  await ready();
  const depoA = await depoBaru('Depo Uji R2 A');
  const depoB = await depoBaru('Depo Uji R2 B');
  const brg = await barangBaru();
  const apt = await penggunaBaru('APOTEKER', [depoA], ['logistik.lihat', 'logistik.minta']);
  const ck = await tokenUntuk(apt);
  assert.equal((await call(ck, 'GET', `/logistik/gudang/stok?unit_id=${depoA}`)).status, 200);
  for (const p of [`/logistik/gudang/stok?unit_id=${depoB}`, `/logistik/gudang/batch?unit_id=${depoB}&barang_id=${brg}`, `/logistik/gudang/kartu?unit_id=${depoB}&barang_id=${brg}`]) {
    const r = await call(ck, 'GET', p);
    assert.equal(r.status, 403, p);
    assert.equal(r.json.error.code, 'BUKAN_DEPO');
  }
  const pk = await call(ck, 'POST', '/logistik/gudang/pemakaian', { unit_id: depoB, items: [{ barang_id: brg, qty: 1 }] });
  assert.equal(pk.status, 403);
  // Admin (semua depo) tetap boleh.
  assert.equal((await call(await adminCookie(), 'GET', `/logistik/gudang/stok?unit_id=${depoB}`)).status, 200);
});

test('Lampiran hasil penunjang (endpoint generik /lampiran) hanya boleh diunggah petugas instalasi pemilik order', opts, async () => {
  await ready();
  const unitPoli = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'Poli Uji R2', 'POLI')", [`Q2P${T}`])).insertId;
  ids.unit.push(unitPoli);
  const unitRad = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'Radiologi Uji R2', 'RADIOLOGI')", [`Q2R${T}`])).insertId;
  ids.unit.push(unitRad);
  const penjamin = (await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'")).id;
  const pasien = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, 'PASIEN UJI R2', 'L', '1980-01-01')", [`Q2${T}`])).insertId;
  ids.pasien.push(pasien);
  const kid = (await query("INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, 'RJ', ?, ?, 'DILAYANI', NOW())", [`Q2-${T}`, pasien, unitPoli, penjamin])).insertId;
  ids.kunjungan.push(kid);
  const order = (await query("INSERT INTO order_penunjang (no_order, kunjungan_id, jenis, unit_tujuan_id, waktu_order, status) VALUES (?, ?, 'RADIOLOGI', ?, NOW(), 'DITERIMA')", [`Q2RAD-${T}`, kid, unitRad])).insertId;
  ids.order.push(order);
  const lab = await penggunaBaru('LAB', null);
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5f3b3ba0000000049454e44ae426082', 'hex');
  const unggah = async (cookie) => {
    const fd = new FormData();
    fd.append('entitas', 'order_penunjang');
    fd.append('entitas_id', String(order));
    fd.append('file', new Blob([png], { type: 'image/png' }), 'uji.png');
    const r = await fetch(`${base}/lampiran`, { method: 'POST', headers: { Cookie: cookie, 'X-Requested-With': 'simrs' }, body: fd });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  const r = await unggah(await tokenUntuk(lab));
  assert.equal(r.status, 403, JSON.stringify(r.json));
  assert.equal((await queryOne("SELECT COUNT(*) AS n FROM lampiran WHERE entitas = 'order_penunjang' AND entitas_id = ?", [order])).n, 0);
});
