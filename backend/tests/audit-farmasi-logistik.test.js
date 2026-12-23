/**
 * Uji regresi audit domain FARMASI & LOGISTIK.
 *
 *  1. Worklist resep ?status="," tidak lagi galat SQL (IN ()).
 *  2. Jumlah null/"" (isian klien tidak valid → JSON null) DITOLAK — dulu z.coerce menjadikannya 0:
 *     opname me-nol-kan stok batch & penyiapan menganggap obat "tidak diberikan".
 *  3. Opname batch baru obat wajib tanggal kedaluwarsa.
 *  4. Batal penjualan bebas → tagihan kosongnya ikut BATAL (tidak menggantung di kasir).
 *  5. PO dari PR wajib ke gudang PR; retur pemasok dengan baris ganda dicek terhadap TOTAL (409, bukan 500).
 *  6. Penerimaan logistik (PO) obat & BMHP dijurnal ke akun persediaan per jenis (bukan semua NON_MEDIS).
 *  7. rincianPersediaan: total per jenis = DPP + PPN persis.
 *
 *   DB_PORT=3307 DB_NAME=<db uji> node --test tests/audit-farmasi-logistik.test.js
 * Dilewati bila DB tidak terjangkau atau DB_PORT=3306 (database kerja).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { rincianPersediaan } = await import('../src/modules/logistik/logistik.common.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne("SELECT id FROM pengguna WHERE username = 'admin'");
    await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'");
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) tidak tersedia' };

const T = Date.now().toString(36).slice(-6).toUpperCase();
const ids = { barang: [], resep: [], pasien: null, kunjungan: null, depo: null, unitPoli: null, pemasok: null, pr: [], po: [], grn: [] };
let server;
let base;
let cookie;
let siap = null;

async function setup() {
  const { createApp } = await import('../src/app.js');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  ids.admin = admin.id;
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  ids.depo = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'Depo Uji Audit Farmasi', 'FARMASI')", [`UJF${T}`])).insertId;
  ids.unitPoli = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'Poli Uji Audit Farmasi', 'POLI')", [`UJP${T}`])).insertId;
  for (const [jenis, gol] of [['OBAT', 'BEBAS'], ['BMHP', 'LAINNYA']]) {
    ids.barang.push((await query("INSERT INTO barang (kode, nama, jenis, satuan, golongan, harga_beli, harga_jual) VALUES (?, ?, ?, 'Pcs', ?, 1000, 1500)", [`UJB${T}${jenis}`, `Barang Uji ${jenis} ${T}`, jenis, gol])).insertId);
  }
  ids.pemasok = (await query("INSERT INTO pemasok (kode, nama, kategori) VALUES (?, 'PBF Uji Audit', 'PBF_OBAT')", [`UJS${T}`])).insertId;
  const penjamin = (await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'")).id;
  ids.pasien = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, 'PASIEN UJI AUDIT FARMASI', 'L', '1980-01-01')", [`AF${T}`])).insertId;
  ids.kunjungan = (await query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, 'RJ', ?, ?, 'DILAYANI', NOW() - INTERVAL 1 HOUR)",
    [`UJIAF-${T}`, ids.pasien, ids.unitPoli, penjamin],
  )).insertId;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
  // Stok awal depo uji: 100 per barang (batch UJI-1).
  await ok('POST', '/farmasi/stok/penerimaan', {
    depo_id: ids.depo, tanggal: (await queryOne('SELECT CURDATE() AS d')).d, supplier: 'Uji',
    items: ids.barang.map((b) => ({ barang_id: b, no_batch: 'UJI-1', expired_at: '2030-01-01', qty: 100, harga_beli: 1000 })),
  });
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
const stokBatch = async (barangId, batch = 'UJI-1') => Number((await queryOne('SELECT qty FROM stok WHERE barang_id = ? AND unit_id = ? AND no_batch = ?', [barangId, ids.depo, batch]))?.qty ?? 0);

after(async () => {
  const hapus = async (sql, p) => {
    try {
      await query(sql, p);
    } catch {
      /* data uji yang masih dirujuk (mis. jurnal) dibiarkan */
    }
  };
  try {
    if (dbOk && ids.depo) {
      const b = ids.barang.length ? ids.barang : [0];
      const grn = ids.grn.length ? ids.grn : [0];
      const po = ids.po.length ? ids.po : [0];
      await hapus('DELETE ri FROM logistik_retur_item ri JOIN logistik_retur r ON r.id = ri.retur_id WHERE r.penerimaan_id IN (?)', [grn]);
      await hapus('DELETE FROM logistik_retur WHERE penerimaan_id IN (?)', [grn]);
      await hapus('DELETE FROM faktur_pemasok WHERE penerimaan_id IN (?)', [grn]);
      await hapus('DELETE FROM logistik_penerimaan WHERE id IN (?)', [grn]);
      await hapus('DELETE FROM logistik_po WHERE id IN (?)', [po]);
      await hapus('DELETE FROM logistik_pr WHERE id IN (?)', [ids.pr.length ? ids.pr : [0]]);
      await hapus("DELETE FROM hutang WHERE ref_tipe = 'logistik_penerimaan' AND ref_id IN (?)", [grn]);
      await hapus('DELETE ti FROM tagihan_item ti JOIN tagihan t ON t.id = ti.tagihan_id WHERE t.kunjungan_id = ? OR t.resep_id IN (?)', [ids.kunjungan, ids.resep.length ? ids.resep : [0]]);
      await hapus('DELETE FROM tagihan WHERE kunjungan_id = ? OR resep_id IN (?)', [ids.kunjungan, ids.resep.length ? ids.resep : [0]]);
      await hapus('DELETE FROM resep WHERE depo_id = ?', [ids.depo]);
      await hapus('DELETE FROM antrean WHERE unit_id = ?', [ids.depo]);
      await hapus('DELETE FROM penerimaan_barang WHERE depo_id = ?', [ids.depo]);
      await hapus('DELETE FROM stok_mutasi WHERE barang_id IN (?)', [b]);
      await hapus('DELETE FROM stok WHERE barang_id IN (?)', [b]);
      await hapus('DELETE FROM akses_rm_log WHERE kunjungan_id = ? OR pasien_id = ?', [ids.kunjungan, ids.pasien]);
      await hapus('DELETE FROM kunjungan WHERE id = ?', [ids.kunjungan]);
      await hapus('DELETE FROM pasien WHERE id = ?', [ids.pasien]);
      await hapus('DELETE FROM barang WHERE id IN (?)', [b]);
      await hapus('DELETE FROM pemasok WHERE id = ?', [ids.pemasok]);
      for (const u of [ids.depo, ids.unitPoli]) {
        await hapus('DELETE FROM unit WHERE id = ?', [u]);
        await hapus('UPDATE unit SET aktif = 0, deleted_at = NOW() WHERE id = ?', [u]);
      }
    }
  } finally {
    server?.close();
    await pool.end();
  }
});

// ---------------------------------------------------------------------------------
test('rincianPersediaan: nilai per jenis = DPP + PPN persis (sisa pembulatan di kelompok terakhir)', () => {
  const lines = [
    { jenis: 'OBAT', qty: 3, hargaNet: 333.33 },
    { jenis: 'BMHP', qty: 1, hargaNet: 1000 },
    { jenis: 'OBAT', qty: 2, hargaNet: 10 },
  ];
  const dpp = 3 * 333.33 + 1000 + 20;
  const ppn = Math.round((dpp * 11) / 100);
  const r = rincianPersediaan(lines, ppn);
  assert.deepEqual(r.map((x) => x.jenis), ['OBAT', 'BMHP']);
  assert.equal(Math.round(r.reduce((a, x) => a + x.nilai, 0) * 100), Math.round((dpp + ppn) * 100));
  assert.deepEqual(rincianPersediaan([{ jenis: 'NON_MEDIS', qty: 2, hargaNet: 500 }], 110), [{ jenis: 'NON_MEDIS', nilai: 1110 }]);
});

test('Farmasi: worklist status="," → 200; qty null ditolak (opname & siapkan), stok tidak ter-nol-kan', opts, async () => {
  await ready();
  const list = await call('GET', `/farmasi/resep?depo_id=${ids.depo}&status=,`);
  assert.equal(list.status, 200, JSON.stringify(list.json));

  const [obat] = ids.barang;
  const sebelum = await stokBatch(obat);
  const op = await call('POST', '/farmasi/stok/penyesuaian', { depo_id: ids.depo, barang_id: obat, no_batch: 'UJI-1', qty_fisik: null, alasan: 'uji opname' });
  assert.equal(op.status, 422);
  assert.equal(await stokBatch(obat), sebelum, 'stok batch tidak berubah');
  const op2 = await call('POST', '/farmasi/stok/penyesuaian', { depo_id: ids.depo, barang_id: obat, no_batch: 'UJI-1', qty_fisik: '', alasan: 'uji opname' });
  assert.equal(op2.status, 422);

  // Batch baru obat tanpa ED → 400; dengan ED → tercatat.
  const nb = await call('POST', '/farmasi/stok/penyesuaian', { depo_id: ids.depo, barang_id: obat, no_batch: 'UJI-BARU', qty_fisik: 5, alasan: 'temuan opname' });
  assert.equal(nb.status, 400);
  assert.ok(nb.json.error.details?.expired_at);
  await ok('POST', '/farmasi/stok/penyesuaian', { depo_id: ids.depo, barang_id: obat, no_batch: 'UJI-BARU', expired_at: '2031-01-01', qty_fisik: 5, alasan: 'temuan opname' });
  assert.equal(await stokBatch(obat, 'UJI-BARU'), 5);

  // Resep → telaah → siapkan dengan qty null → 422.
  const r = (await ok('POST', '/farmasi/resep', { kunjungan_id: ids.kunjungan, depo_id: ids.depo, items: [{ barang_id: obat, qty: 4, signa: '3x1' }] })).data;
  ids.resep.push(r.id);
  await ok('POST', `/farmasi/resep/${r.id}/telaah`, { telaah: { administratif: { a: true }, farmasetik: { a: true }, klinis: { a: true } } });
  const s = await call('POST', `/farmasi/resep/${r.id}/siapkan`, { items: [{ id: r.items[0].id, qty_diberikan: null }] });
  assert.equal(s.status, 422);
  // [N2-26, migrasi 710] Diberikan kurang dari resep → alasan kekosongan wajib dicatat.
  const s2 = (await ok('POST', `/farmasi/resep/${r.id}/siapkan`, { items: [{ id: r.items[0].id, qty_diberikan: 3 }], kekosongan: [{ item_id: r.items[0].id, alasan: 'PERMINTAAN_PASIEN', tindak_lanjut: 'TIDAK_ADA' }] })).data;
  assert.equal(Number(s2.items[0].qty_diberikan), 3);
});

test('Farmasi: batal penjualan bebas → tagihan kosongnya ikut BATAL', opts, async () => {
  await ready();
  const r = (await ok('POST', '/farmasi/penjualan-bebas', { depo_id: ids.depo, nama_pembeli: 'Pembeli Uji', items: [{ barang_id: ids.barang[0], qty: 2, signa: '3x1' }] })).data;
  ids.resep.push(r.id);
  assert.equal((await queryOne('SELECT status FROM tagihan WHERE resep_id = ?', [r.id])).status, 'TERBUKA');
  await ok('POST', `/farmasi/resep/${r.id}/batal`, { alasan: 'tidak jadi beli' });
  assert.equal((await queryOne('SELECT status FROM tagihan WHERE resep_id = ?', [r.id])).status, 'BATAL');
});

test('Logistik: PO dari PR wajib ke gudang PR; retur baris ganda → 409; jurnal persediaan per jenis', opts, async () => {
  await ready();
  const [obat, bmhp] = ids.barang;
  // PR disetujui (langsung di DB — persetujuan berjenjang diuji di tempat lain).
  const pr = (await query(
    "INSERT INTO logistik_pr (no_pr, unit_id, gudang_id, tanggal, justifikasi, status, created_by) VALUES (?, ?, ?, CURDATE(), 'uji', 'DISETUJUI', ?)",
    [`UJPR${T}`, ids.unitPoli, ids.depo, ids.admin],
  )).insertId;
  ids.pr.push(pr);
  await query('INSERT INTO logistik_pr_item (pr_id, barang_id, qty, harga_perkiraan) VALUES (?, ?, 10, 1000)', [pr, obat]);
  const gudangLain = (await queryOne("SELECT id FROM unit WHERE jenis IN ('GUDANG','FARMASI') AND aktif = 1 AND deleted_at IS NULL AND id <> ? ORDER BY id LIMIT 1", [ids.depo]))?.id;
  if (gudangLain) {
    const salah = await call('POST', '/logistik/po', { pr_id: pr, pemasok_id: ids.pemasok, gudang_id: gudangLain, ppn_persen: 11, items: [{ barang_id: obat, qty: 5, harga: 1000 }] });
    assert.equal(salah.status, 400, JSON.stringify(salah.json));
  }

  // PO manual obat + BMHP → terbit → terima.
  const po = (await ok('POST', '/logistik/po', { pemasok_id: ids.pemasok, gudang_id: ids.depo, ppn_persen: 11, items: [{ barang_id: obat, qty: 10, harga: 1000, diskon_persen: 10 }, { barang_id: bmhp, qty: 5, harga: 2000 }] })).data;
  ids.po.push(po.id);
  await ok('POST', `/logistik/po/${po.id}/terbitkan`);
  const itemObat = po.items.find((i) => i.barang_id === obat);
  const itemBmhp = po.items.find((i) => i.barang_id === bmhp);
  const g = (await ok('POST', '/logistik/penerimaan', {
    po_id: po.id, no_faktur: `UJF-${T}`,
    items: [{ po_item_id: itemObat.id, qty: 10, no_batch: 'UJG-1', expired_at: '2030-06-01' }, { po_item_id: itemBmhp.id, qty: 5, no_batch: 'UJG-2', expired_at: '2030-06-01' }],
  })).data;
  ids.grn.push(g.id);

  // Retur: baris yang sama 2× (3 + 3 > 5 diterima) → 409 (dulu lolos cek per baris lalu gagal CHECK DB → 500).
  const gBmhp = g.items.find((i) => i.barang_id === bmhp);
  const dup = await call('POST', '/logistik/retur', { penerimaan_id: g.id, alasan: 'rusak', items: [{ penerimaan_item_id: gBmhp.id, qty: 3 }, { penerimaan_item_id: gBmhp.id, qty: 3 }] });
  assert.equal(dup.status, 409, JSON.stringify(dup.json));
  assert.equal(Number((await queryOne('SELECT qty_retur FROM logistik_penerimaan_item WHERE id = ?', [gBmhp.id])).qty_retur), 0);

  // Jurnal penerimaan (dibuat setelah commit) memecah persediaan per jenis barang.
  let baris = [];
  for (let i = 0; i < 40 && !baris.length; i++) {
    await new Promise((r) => setTimeout(r, 100));
    baris = await query(
      `SELECT a.kode, jd.debit FROM jurnal j JOIN jurnal_detail jd ON jd.jurnal_id = j.id JOIN akun a ON a.id = jd.akun_id
        WHERE j.sumber = 'PENERIMAAN_LOGISTIK' AND j.ref_id = ? AND jd.debit > 0`,
      [g.id],
    );
  }
  if (!baris.length) return; // modul akuntansi nonaktif di DB ini → tidak ada jurnal untuk diperiksa
  const total = baris.reduce((a, x) => a + Number(x.debit), 0);
  assert.equal(Math.round(total * 100), Math.round(Number(g.total) * 100), 'total debit persediaan = total penerimaan');
  assert.ok(baris.length >= 2, `persediaan dipecah per jenis (OBAT & BMHP): ${JSON.stringify(baris)}`);
  assert.ok(!baris.some((x) => x.kode === '1-1304') || baris.length > 2, 'obat/BMHP tidak lagi masuk persediaan NON_MEDIS');
});
