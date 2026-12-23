/**
 * Uji JURNAL OTOMATIS PERGERAKAN STOK (akuntansi/posting-stok.js, event `stok.mutasi`).
 *
 *   DB_PORT=3307 DB_NAME=fitur_baru node --test tests/jurnal-stok.test.js
 * Dilewati otomatis bila DB tidak terjangkau. Data uji berawalan "UJISTK".
 *
 * Invarian: setiap jurnal SEIMBANG, idempoten (posting ulang tidak menambah jurnal),
 * transfer antar depo dengan akun persediaan sama tidak menghasilkan jurnal.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, transaction, pingDatabase } = await import('../src/db/pool.js');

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
const ids = { pemetaan: [] };
let siap = null;

const akunId = async (kode) => (await queryOne('SELECT id FROM akun WHERE kode = ?', [kode])).id;

async function setup() {
  const { createApp } = await import('../src/app.js');
  const { env } = await import('../src/config/env.js');
  assert.notEqual(env.DB_PORT, 3306, 'JANGAN jalankan uji ini terhadap database kerja (3306)');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  ids.admin = admin.id;
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
  // COA standar dimuat saat modul akuntansi diimpor (ensureDefaultCoa) — tunggu sampai ada.
  for (let i = 0; i < 50 && !(await queryOne("SELECT id FROM akun WHERE kode = '5-3104'")); i++) await new Promise((r) => setTimeout(r, 100));
  ids.depoA = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'Depo Uji STK A', 'FARMASI')", [`UJISTKA${T}`])).insertId;
  ids.depoB = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'Depo Uji STK B', 'FARMASI')", [`UJISTKB${T}`])).insertId;
  ids.ruang = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'Ruang Uji STK', 'POLI')", [`UJISTKR${T}`])).insertId;
  ids.barang = (await query("INSERT INTO barang (kode, nama, jenis, satuan, harga_beli, harga_jual) VALUES (?, 'UJI STK KASA', 'BMHP', 'PCS', 1000, 1500)", [`UJISTK${T}`])).insertId;
  const { masukBatch } = await import('../src/modules/farmasi/stok.service.js');
  await transaction(async (conn) => {
    await masukBatch(conn, { barangId: ids.barang, unitId: ids.depoA, noBatch: 'B1', expiredAt: '2030-01-01', qty: 100, hargaBeli: 1000, refTipe: 'UJI_SALDO_AWAL' });
    await masukBatch(conn, { barangId: ids.barang, unitId: ids.ruang, noBatch: 'B1', expiredAt: '2030-01-01', qty: 50, hargaBeli: 1000, refTipe: 'UJI_SALDO_AWAL' });
  });
}
const ready = () => (siap ??= setup());

const call = (method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    json: await r.json(),
  }));

/** Id kartu stok terbaru barang uji (setelah aksi). */
const mutasiTerakhir = async (n = 1) => (await query('SELECT id FROM stok_mutasi WHERE barang_id = ? ORDER BY id DESC LIMIT ?', [ids.barang, n])).map((r) => r.id);

/** Tunggu sampai semua baris kartu stok diproses posting (event async) lalu kembalikan jurnalnya. */
async function tungguJurnal(mutasiIds) {
  for (let i = 0; i < 60; i++) {
    const rows = await query('SELECT mutasi_id, jurnal_id FROM akuntansi_stok_jurnal WHERE mutasi_id IN (?)', [mutasiIds]);
    if (rows.length === mutasiIds.length) {
      const jid = [...new Set(rows.map((r) => r.jurnal_id).filter(Boolean))];
      if (!jid.length) return null;
      return {
        jurnal: await queryOne('SELECT * FROM jurnal WHERE id = ?', [jid[0]]),
        detail: await query('SELECT d.*, a.kode FROM jurnal_detail d JOIN akun a ON a.id = d.akun_id WHERE d.jurnal_id = ? ORDER BY d.urutan', [jid[0]]),
      };
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  const gagal = await query("SELECT sumber, pesan FROM akuntansi_posting_gagal WHERE sumber LIKE 'STOK\\_%' AND selesai = 0 ORDER BY id DESC LIMIT 3");
  throw new Error(`Jurnal stok tidak terbentuk untuk mutasi ${mutasiIds}: ${JSON.stringify(gagal)}`);
}

function seimbang(detail) {
  const d = detail.reduce((a, x) => a + Math.round(Number(x.debit) * 100), 0);
  const k = detail.reduce((a, x) => a + Math.round(Number(x.kredit) * 100), 0);
  assert.equal(d, k, 'jurnal seimbang');
  return d / 100;
}

after(async () => {
  if (dbOk && ids.barang) {
    if (ids.pemetaan.length) await query('DELETE FROM akun_pemetaan WHERE id IN (?)', [ids.pemetaan]).catch(() => {});
    await query('UPDATE barang SET aktif = 0 WHERE id = ?', [ids.barang]).catch(() => {});
    await query('UPDATE unit SET aktif = 0 WHERE id IN (?)', [[ids.depoA, ids.depoB, ids.ruang]]).catch(() => {});
  }
  server?.close();
  await pool.end();
});

// ---------------------------------------------------------------------------------
test('Klasifikasi kartu stok & nilai transfer seimbang (fungsi murni)', opts, async () => {
  const { kategoriMutasi, nilaiBaris } = await import('../src/modules/akuntansi/posting-stok.js');
  assert.equal(kategoriMutasi({ jenis: 'KELUAR', ref_tipe: 'BMHP' }), 'BMHP_PASIEN');
  assert.equal(kategoriMutasi({ jenis: 'RETUR', ref_tipe: 'BMHP_RETUR' }), 'BMHP_PASIEN');
  assert.equal(kategoriMutasi({ jenis: 'KELUAR', ref_tipe: 'PEMAKAIAN' }), 'PEMAKAIAN_UNIT');
  assert.equal(kategoriMutasi({ jenis: 'RUSAK_EXPIRED', ref_tipe: 'PEMUSNAHAN' }), 'PEMUSNAHAN');
  assert.equal(kategoriMutasi({ jenis: 'PENYESUAIAN', ref_tipe: 'OPNAME' }), 'OPNAME');
  assert.equal(kategoriMutasi({ jenis: 'TRANSFER_MASUK', ref_tipe: 'PERMINTAAN_UNIT' }), 'TRANSFER');
  assert.equal(kategoriMutasi({ jenis: 'KELUAR', ref_tipe: 'RESEP_ITEM' }), null, 'HPP resep dijurnal posting.js');
  assert.equal(kategoriMutasi({ jenis: 'MASUK', ref_tipe: 'PENERIMAAN' }), null);
  // Transfer: harga batch tujuan berbeda tetap dinilai dengan harga asal → total nol.
  const v = nilaiBaris(
    [
      { id: 1, barang_id: 9, no_batch: 'X', qty: -3, harga: 333.33 },
      { id: 2, barang_id: 9, no_batch: 'X', qty: 1, harga: 999 },
      { id: 3, barang_id: 9, no_batch: 'X', qty: 2, harga: 999 },
    ],
    'TRANSFER',
  );
  assert.equal([...v.values()].reduce((a, b) => a + b, 0), 0);
  assert.throws(() => nilaiBaris([{ id: 1, barang_id: 9, no_batch: 'X', qty: -3, harga: 1 }], 'TRANSFER'), /keluar/);
});

test('Pemusnahan rusak/kedaluwarsa → Dr Beban kerugian / Cr Persediaan BMHP, idempoten', opts, async () => {
  await ready();
  const r = await call('POST', '/farmasi/stok/rusak-expired', { depo_id: ids.depoA, barang_id: ids.barang, no_batch: 'B1', qty: 2, alasan: 'Uji: kemasan rusak' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const [mid] = await mutasiTerakhir();
  const j = await tungguJurnal([mid]);
  assert.equal(j.jurnal.sumber, 'STOK_PEMUSNAHAN');
  assert.equal(seimbang(j.detail), 2000);
  assert.deepEqual(j.detail.map((d) => [d.kode, Number(d.debit), Number(d.kredit)]), [['5-3104', 2000, 0], ['1-1302', 0, 2000]]);
  // Idempoten: posting ulang event yang sama & rekonsiliasi rentang tidak menambah jurnal.
  const { postStokMutasi, postingUlangStok } = await import('../src/modules/akuntansi/posting-stok.js');
  await postStokMutasi({ mutasiIds: [mid] });
  const today = new Date().toISOString().slice(0, 10);
  await postingUlangStok(today, today);
  const n = await queryOne("SELECT COUNT(*) AS n FROM jurnal WHERE sumber = 'STOK_PEMUSNAHAN' AND ref_id = ? AND status = 'POSTED'", [mid]);
  assert.equal(Number(n.n), 1);
});

test('Stock opname selisih kurang & lebih', opts, async () => {
  await ready();
  // Stok batch B1 di depo A sekarang 98 → fisik 95 (kurang 3) lalu 97 (lebih 2).
  const r1 = await call('POST', '/farmasi/stok/penyesuaian', { depo_id: ids.depoA, barang_id: ids.barang, no_batch: 'B1', qty_fisik: 95, alasan: 'Uji opname' });
  assert.equal(r1.status, 200, JSON.stringify(r1.json));
  const j1 = await tungguJurnal(await mutasiTerakhir());
  assert.equal(seimbang(j1.detail), 3000);
  assert.deepEqual(j1.detail.map((d) => [d.kode, Number(d.debit) > 0 ? 'D' : 'K']), [['5-3105', 'D'], ['1-1302', 'K']]);
  const r2 = await call('POST', '/farmasi/stok/penyesuaian', { depo_id: ids.depoA, barang_id: ids.barang, no_batch: 'B1', qty_fisik: 97, alasan: 'Uji opname ulang' });
  assert.equal(r2.status, 200);
  const j2 = await tungguJurnal(await mutasiTerakhir());
  assert.equal(seimbang(j2.detail), 2000);
  assert.deepEqual(j2.detail.map((d) => [d.kode, Number(d.debit) > 0 ? 'D' : 'K']), [['1-1302', 'D'], ['4-2103', 'K']]);
});

test('Transfer antar depo: akun sama → tanpa jurnal; akun persediaan per unit berbeda → jurnal seimbang', opts, async () => {
  await ready();
  const r1 = await call('POST', '/farmasi/stok/transfer', { dari_depo_id: ids.depoA, ke_depo_id: ids.depoB, items: [{ barang_id: ids.barang, qty: 5 }] });
  assert.equal(r1.status, 201, JSON.stringify(r1.json));
  const m1 = await mutasiTerakhir(2);
  assert.equal(await tungguJurnal(m1), null, 'tidak ada efek akuntansi');

  // Depo B memakai akun persediaan sendiri (pemetaan khusus unit).
  ids.pemetaan.push((await query("INSERT INTO akun_pemetaan (kunci, unit_id, akun_id, keterangan) VALUES ('PERSEDIAAN.BMHP', ?, ?, 'uji')", [ids.depoB, await akunId('1-1303')])).insertId);
  const r2 = await call('POST', '/farmasi/stok/transfer', { dari_depo_id: ids.depoA, ke_depo_id: ids.depoB, items: [{ barang_id: ids.barang, qty: 4 }] });
  assert.equal(r2.status, 201);
  const j = await tungguJurnal(await mutasiTerakhir(2));
  assert.equal(j.jurnal.sumber, 'STOK_TRANSFER');
  assert.equal(seimbang(j.detail), 4000);
  const sisi = Object.fromEntries(j.detail.map((d) => [d.kode, Number(d.debit) - Number(d.kredit)]));
  assert.deepEqual(sisi, { '1-1302': -4000, '1-1303': 4000 });
});

test('Pemakaian unit → beban pemakaian (bisa dipetakan per unit); pemakaian BMHP pasien → HPP', opts, async () => {
  await ready();
  // Beban pemakaian ruang uji dipetakan khusus ke 5-2209.
  ids.pemetaan.push((await query("INSERT INTO akun_pemetaan (kunci, unit_id, akun_id, keterangan) VALUES ('STOK.BEBAN_PEMAKAIAN', ?, ?, 'uji')", [ids.ruang, await akunId('5-2209')])).insertId);
  const r = await call('POST', '/logistik/gudang/pemakaian', { unit_id: ids.ruang, keterangan: 'Uji pemakaian', items: [{ barang_id: ids.barang, qty: 3 }] });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const j = await tungguJurnal(await mutasiTerakhir());
  assert.equal(j.jurnal.sumber, 'STOK_PEMAKAIAN_UNIT');
  assert.equal(seimbang(j.detail), 3000);
  assert.deepEqual(j.detail.map((d) => d.kode), ['5-2209', '1-1302']);
  assert.equal(j.detail[0].unit_id, ids.ruang);

  // BMHP ke pasien (ref BMHP) + retur sebagian → HPP lalu pembalik.
  const { keluarFEFO, masukBatch } = await import('../src/modules/farmasi/stok.service.js');
  await transaction((conn) => keluarFEFO(conn, { barangId: ids.barang, unitId: ids.ruang, qty: 2, refTipe: 'BMHP', refId: 999000 + Number(T.slice(-3)), keterangan: 'Uji BMHP pasien' }));
  const jb = await tungguJurnal(await mutasiTerakhir());
  assert.equal(jb.jurnal.sumber, 'STOK_BMHP_PASIEN');
  assert.deepEqual(jb.detail.map((d) => [d.kode, Number(d.debit) > 0 ? 'D' : 'K']), [['5-1102', 'D'], ['1-1302', 'K']]);
  await transaction((conn) => masukBatch(conn, { barangId: ids.barang, unitId: ids.ruang, noBatch: 'B1', qty: 1, hargaBeli: 1000, jenis: 'RETUR', refTipe: 'BMHP_RETUR', refId: 1 }));
  const jr = await tungguJurnal(await mutasiTerakhir());
  assert.equal(seimbang(jr.detail), 1000);
  assert.deepEqual(jr.detail.map((d) => [d.kode, Number(d.debit) > 0 ? 'D' : 'K']).sort(), [['1-1302', 'D'], ['5-1102', 'K']]);
});

test('Rollback transaksi stok → tidak ada event/jurnal', opts, async () => {
  await ready();
  const sebelum = await queryOne('SELECT MAX(id) AS id FROM stok_mutasi');
  const { kurangiBatch } = await import('../src/modules/farmasi/stok.service.js');
  await assert.rejects(() =>
    transaction(async (conn) => {
      await kurangiBatch(conn, { barangId: ids.barang, unitId: ids.depoA, noBatch: 'B1', qty: 1, refTipe: 'PEMUSNAHAN', keterangan: 'Uji rollback' });
      throw new Error('batal');
    }),
  );
  await new Promise((r) => setTimeout(r, 300));
  const n = await queryOne('SELECT COUNT(*) AS n FROM akuntansi_stok_jurnal WHERE mutasi_id > ?', [sebelum.id ?? 0]);
  assert.equal(Number(n.n), 0);
});
