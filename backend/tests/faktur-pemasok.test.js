/**
 * Verifikasi faktur pemasok — pencocokan 3 arah (PO ↔ penerimaan ↔ tagihan) & PPN masukan (P2-7, migrasi 831):
 * toleransi harga/rupiah, ditagih > diterima ditolak, selisih wajib disetujui pengguna lain, jurnal selisih & nilai
 * utang mengikuti tagihan, penjaga pembayaran, pembatalan verifikasi, no. faktur pajak, PPN dikreditkan
 * (persediaan = DPP, Dr PPN Masukan; retur mengurangi PPN Masukan), laporan PPN masukan.
 * Jalankan serial terhadap DB uji (port 3307).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { formatDate } = await import('../src/utils/date.js');
const { cocokkanTagihan } = await import('../src/modules/akuntansi/faktur-pemasok.js');

let dbOk = true;
try {
  await pingDatabase();
} catch {
  dbOk = false;
}
const opts = { skip: !dbOk && 'DB uji tidak tersedia' };

let server;
let base;
const T = Date.now().toString().slice(-6);
const ids = {};
const cookies = {};
let siap = null;
const HARI = formatDate();
// No. faktur pajak unik per jalannya uji (16–17 digit).
const NSFP1 = `040025${T.padStart(11, '0')}`;
const NSFP2 = `0100002${T.padStart(9, '0')}`;
const NSFP3 = `0400259${T.padStart(10, '0')}`;

async function tokenUntuk(username) {
  const { env } = await import('../src/config/env.js');
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE username = ?', [username]);
  return `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
}

async function setup() {
  const { createApp } = await import('../src/app.js');
  const { env } = await import('../src/config/env.js');
  assert.notEqual(env.DB_PORT, 3306, 'JANGAN jalankan uji ini terhadap database kerja (3306)');
  cookies.admin = await tokenUntuk('admin');
  const bcrypt = (await import('bcryptjs')).default;
  const pr = await queryOne("SELECT id FROM peran WHERE kode = 'KEUANGAN'");
  const uname = `ujifp${T}keu`;
  ids.keu = (await query('INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, ?, ?)', [uname, `UJI FP KEU ${T}`, await bcrypt.hash('UjiFp123!', 4), pr.id])).insertId;
  cookies.keu = await tokenUntuk(uname);
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
  ids.gudang = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, 'GUDANG')", [`UFG${T}`, `Gudang Uji FP ${T}`])).insertId;
  const brg = (k) => query("INSERT INTO barang (kode, nama, jenis, satuan, golongan, harga_beli) VALUES (?, ?, 'NON_MEDIS', 'Pcs', 'BEBAS', 1000)", [`UFB${T}${k}`, `Barang Uji FP ${k} ${T}`]).then((r) => r.insertId);
  ids.a = await brg('A');
  ids.b = await brg('B');
  ids.pemasok = (await query("INSERT INTO pemasok (kode, nama, kategori, npwp) VALUES (?, ?, 'UMUM', '012345678901000')", [`UFS${T}`, `CV Uji Faktur ${T}`])).insertId;
  ids.bank = (await queryOne("SELECT id FROM rekening_kas WHERE kode = 'BANK-1'")).id;
  await query("DELETE FROM akuntansi_pengaturan WHERE kunci = 'pembelian'");
}
const ready = () => (siap ??= setup());

const call = (who, method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookies[who], 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    json: await r.json(),
  }));
const harus = async (who, method, path, body, status = 200) => {
  const r = await call(who, method, path, body);
  assert.equal(r.status, status, `${method} ${path}: ${JSON.stringify(r.json)}`);
  return r.json.data;
};
const tunggu = async (fn, pesan) => {
  for (let i = 0; i < 80; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(pesan);
};
const atur = (nilai) => harus('admin', 'PUT', '/akuntansi/pengaturan/pembelian', { toleransi_harga_persen: 1, toleransi_rupiah: 100, wajib_cocok_sebelum_bayar: true, ppn_masukan_dikreditkan: false, ...nilai });

/** PO (A 10 × 10.000, B 5 × 20.000, PPN 11%) → terbit → diterima penuh. */
async function poDiterima(noFaktur) {
  const po = await harus('admin', 'POST', '/logistik/po', { pemasok_id: ids.pemasok, gudang_id: ids.gudang, ppn_persen: 11, items: [{ barang_id: ids.a, qty: 10, harga: 10000 }, { barang_id: ids.b, qty: 5, harga: 20000 }] }, 201);
  await harus('admin', 'POST', `/logistik/po/${po.id}/terbitkan`);
  const g = await harus('admin', 'POST', '/logistik/penerimaan', {
    po_id: po.id,
    no_faktur: noFaktur,
    items: po.items.map((i) => ({ po_item_id: i.id, qty: Number(i.qty), no_batch: '-' })),
  }, 201);
  const h = await tunggu(() => queryOne("SELECT * FROM hutang WHERE ref_tipe = 'logistik_penerimaan' AND ref_id = ?", [g.id]), 'utang penerimaan tidak terbentuk');
  const f = await queryOne('SELECT * FROM faktur_pemasok WHERE penerimaan_id = ?', [g.id]);
  const gi = (barangId) => g.items.find((i) => i.barang_id === barangId).id;
  return { g, h, f, giA: gi(ids.a), giB: gi(ids.b) };
}
const jurnalBaris = (jurnalId) =>
  query('SELECT a.kode, jd.debit, jd.kredit FROM jurnal_detail jd JOIN akun a ON a.id = jd.akun_id WHERE jd.jurnal_id = ? ORDER BY jd.id', [jurnalId]);

after(async () => {
  if (dbOk) {
    await query("DELETE FROM akuntansi_pengaturan WHERE kunci = 'pembelian'").catch(() => {});
    if (ids.keu) await query('UPDATE pengguna SET aktif = 0 WHERE id = ?', [ids.keu]).catch(() => {});
  }
  server?.close();
  await pool.end();
});

test('cocokkanTagihan: toleransi harga & PPN, ditagih > diterima ditolak, ditagih kurang = temuan', () => {
  const grn = [{ id: 1, qty: 10, harga_net: 10000, nama: 'A' }, { id: 2, qty: 5, harga_net: 20000, nama: 'B' }];
  const dasar = { grn, ppnPersen: 11, totalGrn: 222000, toleransiPersen: 1, toleransiRupiah: 100 };
  const cocok = cocokkanTagihan({ ...dasar, input: [{ penerimaan_item_id: 1, qty_tagih: 10, harga_tagih: 10050 }, { penerimaan_item_id: 2, qty_tagih: 5, harga_tagih: 20000 }], ppnTagih: 22055 });
  assert.equal(cocok.status, 'COCOK');
  assert.equal(cocok.total, 222555);
  assert.equal(cocok.deltaSen, 55500);
  const mahal = cocokkanTagihan({ ...dasar, input: [{ penerimaan_item_id: 1, qty_tagih: 10, harga_tagih: 10000 }, { penerimaan_item_id: 2, qty_tagih: 5, harga_tagih: 22000 }], ppnTagih: 23100 });
  assert.equal(mahal.status, 'SELISIH');
  assert.match(mahal.temuan.join(), /harga beda 10\.00%/);
  const ppnSalah = cocokkanTagihan({ ...dasar, input: [{ penerimaan_item_id: 1, qty_tagih: 10, harga_tagih: 10000 }, { penerimaan_item_id: 2, qty_tagih: 5, harga_tagih: 20000 }], ppnTagih: 22500 });
  assert.equal(ppnSalah.status, 'SELISIH', 'PPN tidak sesuai tarif di luar toleransi');
  const kurang = cocokkanTagihan({ ...dasar, input: [{ penerimaan_item_id: 1, qty_tagih: 8, harga_tagih: 10000 }, { penerimaan_item_id: 2, qty_tagih: 5, harga_tagih: 20000 }], ppnTagih: 19800 });
  assert.equal(kurang.status, 'SELISIH');
  assert.throws(() => cocokkanTagihan({ ...dasar, input: [{ penerimaan_item_id: 1, qty_tagih: 11, harga_tagih: 10000 }, { penerimaan_item_id: 2, qty_tagih: 5, harga_tagih: 20000 }], ppnTagih: 0 }), /melebihi yang diterima/);
  assert.throws(() => cocokkanTagihan({ ...dasar, input: [{ penerimaan_item_id: 1, qty_tagih: 10, harga_tagih: 10000 }], ppnTagih: 0 }), /belum diisi/);
});

test('Verifikasi 3 arah: COCOK dalam toleransi → dibukukan; SELISIH → disetujui pengguna lain; penjaga bayar; batal verifikasi', opts, async () => {
  await ready();
  await atur({});
  const { h, f, giA, giB } = await poDiterima(`UFP-${T}-1`);
  assert.equal(Number(h.nominal), 222000);
  assert.equal(f.status_cocok, 'BELUM');
  assert.equal(Number(f.total_grn), 222000);

  // Belum diverifikasi → tidak bisa dibayar (wajib cocok aktif).
  const dini = await call('keu', 'POST', `/akuntansi/hutang/${h.id}/bayar`, { tanggal: HARI, jumlah: 1000, rekening_id: ids.bank });
  assert.equal(dini.status, 409, JSON.stringify(dini.json));
  assert.match(dini.json.error?.message ?? JSON.stringify(dini.json), /belum diverifikasi/);

  // Ditagih melebihi yang diterima → ditolak.
  const lebih = await call('keu', 'POST', `/akuntansi/faktur-pemasok/${f.id}/verifikasi`, { items: [{ penerimaan_item_id: giA, qty_tagih: 12, harga_tagih: 10000 }, { penerimaan_item_id: giB, qty_tagih: 5, harga_tagih: 20000 }], ppn_tagih: 24200 });
  assert.equal(lebih.status, 409);

  // Harga A naik 0,5% (≤ toleransi 1%) + PPN sesuai → COCOK, selisih 555 dibukukan & utang mengikuti tagihan.
  const v1 = await harus('keu', 'POST', `/akuntansi/faktur-pemasok/${f.id}/verifikasi`, {
    items: [{ penerimaan_item_id: giA, qty_tagih: 10, harga_tagih: 10050 }, { penerimaan_item_id: giB, qty_tagih: 5, harga_tagih: 20000 }],
    ppn_tagih: 22055,
    no_faktur_pajak: NSFP1,
    tgl_faktur_pajak: HARI,
  });
  assert.equal(v1.status_cocok, 'COCOK');
  assert.equal(v1.selisih, 555);
  let fx = await queryOne('SELECT * FROM faktur_pemasok WHERE id = ?', [f.id]);
  assert.equal(Number(fx.total), 222555);
  assert.equal(Number(fx.total_grn), 222000);
  assert.equal(fx.no_faktur_pajak, NSFP1);
  assert.deepEqual(
    (await jurnalBaris(fx.jurnal_selisih_id)).map((r) => [r.kode, Number(r.debit), Number(r.kredit)]),
    [['5-3107', 555, 0], ['2-1103', 0, 555]],
  );
  assert.equal(Number((await queryOne('SELECT nominal FROM hutang WHERE id = ?', [h.id])).nominal), 222555);
  assert.equal((await call('keu', 'POST', `/akuntansi/faktur-pemasok/${f.id}/verifikasi`, { items: [{ penerimaan_item_id: giA, qty_tagih: 10, harga_tagih: 10000 }, { penerimaan_item_id: giB, qty_tagih: 5, harga_tagih: 20000 }], ppn_tagih: 22000 })).status, 409, 'tidak bisa verifikasi dua kali');

  // Sudah cocok → boleh dibayar sebagian.
  await harus('keu', 'POST', `/akuntansi/hutang/${h.id}/bayar`, { tanggal: HARI, jumlah: 100000, rekening_id: ids.bank });

  // Batal verifikasi: petugas utang tanpa akuntansi.setujui tidak boleh membalik penyesuaian yang sudah dibukukan.
  assert.equal((await call('keu', 'POST', `/akuntansi/faktur-pemasok/${f.id}/batal`, { alasan: 'salah input harga' })).status, 403);
  await harus('admin', 'POST', `/akuntansi/faktur-pemasok/${f.id}/batal`, { alasan: 'salah input harga' });
  fx = await queryOne('SELECT * FROM faktur_pemasok WHERE id = ?', [f.id]);
  assert.equal(fx.status_cocok, 'BELUM');
  assert.equal(Number(fx.total), 222000);
  assert.equal(Number(fx.dibayar), 100000);
  assert.equal(fx.status, 'SEBAGIAN');
  assert.equal(Number((await queryOne('SELECT nominal FROM hutang WHERE id = ?', [h.id])).nominal), 222000);
  assert.equal((await queryOne("SELECT COUNT(*) AS n FROM jurnal WHERE sumber = 'SELISIH_FAKTUR' AND ref_tipe = 'faktur_pemasok' AND ref_id = ? AND status = 'POSTED'", [f.id])).n, 0, 'jurnal selisih dibatalkan');

  // Harga B naik 10% → SELISIH (tanpa jurnal) → tetap tidak bisa dibayar → disetujui pengguna lain.
  const v2 = await harus('keu', 'POST', `/akuntansi/faktur-pemasok/${f.id}/verifikasi`, {
    items: [{ penerimaan_item_id: giA, qty_tagih: 10, harga_tagih: 10000 }, { penerimaan_item_id: giB, qty_tagih: 5, harga_tagih: 22000 }],
    ppn_tagih: 23100,
  });
  assert.equal(v2.status_cocok, 'SELISIH');
  assert.equal((await queryOne('SELECT no_faktur_pajak FROM faktur_pemasok WHERE id = ?', [f.id])).no_faktur_pajak, NSFP1, 'verifikasi ulang tanpa NSFP tidak menghapus faktur pajak');
  assert.equal(Number((await queryOne('SELECT nominal FROM hutang WHERE id = ?', [h.id])).nominal), 222000, 'selisih belum dibukukan sebelum disetujui');
  assert.equal((await call('keu', 'POST', `/akuntansi/hutang/${h.id}/bayar`, { tanggal: HARI, jumlah: 1000, rekening_id: ids.bank })).status, 409);
  assert.equal((await call('keu', 'POST', `/akuntansi/faktur-pemasok/${f.id}/setujui`, {})).status, 403, 'petugas utang tidak ber-izin menyetujui');
  const s = await harus('admin', 'POST', `/akuntansi/faktur-pemasok/${f.id}/setujui`, { catatan: 'Kenaikan harga resmi pemasok' });
  assert.equal(s.selisih, 11100);
  fx = await queryOne('SELECT * FROM faktur_pemasok WHERE id = ?', [f.id]);
  assert.equal(fx.status_cocok, 'DISETUJUI');
  assert.equal(Number(fx.total), 233100);
  assert.equal(Number((await queryOne('SELECT nominal FROM hutang WHERE id = ?', [h.id])).nominal), 233100);
  await harus('keu', 'POST', `/akuntansi/hutang/${h.id}/bayar`, { tanggal: HARI, jumlah: 133100, rekening_id: ids.bank });
  fx = await queryOne('SELECT status, dibayar FROM faktur_pemasok WHERE id = ?', [f.id]);
  assert.equal(fx.status, 'LUNAS');

  // Daftar & detail.
  const d = await harus('keu', 'GET', `/akuntansi/faktur-pemasok/${f.id}`);
  assert.equal(d.items.length, 2);
  assert.equal(Number(d.items.find((i) => i.penerimaan_item_id === giB).harga_tagih), 22000);
  const daftar = await call('keu', 'GET', `/akuntansi/faktur-pemasok?q=${encodeURIComponent(`UFP-${T}-1`)}`);
  assert.equal(daftar.json.data.length, 1);
});

test('Pemverifikasi tidak boleh menyetujui selisihnya sendiri; no. faktur pajak unik & berformat', opts, async () => {
  await ready();
  await atur({ wajib_cocok_sebelum_bayar: false });
  const { f, giA, giB } = await poDiterima(`UFP-${T}-2`);
  await harus('admin', 'POST', `/akuntansi/faktur-pemasok/${f.id}/verifikasi`, { items: [{ penerimaan_item_id: giA, qty_tagih: 9, harga_tagih: 10000 }, { penerimaan_item_id: giB, qty_tagih: 5, harga_tagih: 20000 }], ppn_tagih: 20900 });
  assert.equal((await call('admin', 'POST', `/akuntansi/faktur-pemasok/${f.id}/setujui`, {})).status, 403, 'pemisahan tugas berlaku juga untuk admin');
  assert.equal((await call('keu', 'PATCH', `/akuntansi/faktur-pemasok/${f.id}/faktur-pajak`, { no_faktur_pajak: '12345', tgl_faktur_pajak: HARI })).status, 422);
  assert.equal((await call('keu', 'PATCH', `/akuntansi/faktur-pemasok/${f.id}/faktur-pajak`, { no_faktur_pajak: `${NSFP1.slice(0, 3)}.${NSFP1.slice(3, 6)}-${NSFP1.slice(6, 8)}.${NSFP1.slice(8)}`, tgl_faktur_pajak: HARI })).status, 409, 'NSFP sudah dipakai faktur pertama (pemisah diabaikan)');
  await harus('keu', 'PATCH', `/akuntansi/faktur-pemasok/${f.id}/faktur-pajak`, { no_faktur_pajak: `${NSFP2.slice(0, 3)}.${NSFP2.slice(3, 6)}-${NSFP2.slice(6, 8)}.${NSFP2.slice(8)}`, tgl_faktur_pajak: HARI });
  assert.equal((await queryOne('SELECT no_faktur_pajak FROM faktur_pemasok WHERE id = ?', [f.id])).no_faktur_pajak, NSFP2);
});

test('PPN masukan dikreditkan: persediaan = DPP, Dr PPN Masukan; retur & selisih PPN ke PPN Masukan; laporan per masa', opts, async () => {
  await ready();
  await atur({ ppn_masukan_dikreditkan: true, wajib_cocok_sebelum_bayar: false });
  const { g, f, giA, giB } = await poDiterima(`UFP-${T}-3`);
  assert.equal(Number((await queryOne('SELECT ppn_dikreditkan FROM logistik_penerimaan WHERE id = ?', [g.id])).ppn_dikreditkan), 1);
  // Harga perolehan tanpa PPN (batch '-' gudang ini dirata-rata dengan penerimaan uji sebelumnya → cek harga beli barang).
  assert.equal(Number((await queryOne('SELECT harga_beli FROM barang WHERE id = ?', [ids.a])).harga_beli), 10000);
  const jp = await queryOne("SELECT id FROM jurnal WHERE sumber = 'PENERIMAAN_LOGISTIK' AND ref_id = ? AND status = 'POSTED'", [g.id]);
  const bj = (await jurnalBaris(jp.id)).map((r) => [r.kode, Number(r.debit), Number(r.kredit)]);
  assert.deepEqual(bj.find((r) => r[0] === '1-1404'), ['1-1404', 22000, 0]);
  assert.equal(bj.filter((r) => r[0].startsWith('1-130')).reduce((a, r) => a + r[1], 0), 200000, 'persediaan sebesar DPP');

  // Retur 2 × A → nota: Cr persediaan 20.000, Cr PPN masukan 2.200, Dr utang 22.200.
  const ret = await harus('admin', 'POST', '/logistik/retur', { penerimaan_id: g.id, alasan: 'rusak', items: [{ penerimaan_item_id: giA, qty: 2 }] }, 201);
  const jr = await tunggu(() => queryOne("SELECT id FROM jurnal WHERE sumber = 'RETUR_LOGISTIK' AND ref_id = ? AND status = 'POSTED'", [ret.id]), 'jurnal retur tidak terbentuk');
  const br = (await jurnalBaris(jr.id)).map((r) => [r.kode, Number(r.debit), Number(r.kredit)]);
  assert.deepEqual(br.find((r) => r[0] === '1-1404'), ['1-1404', 0, 2200]);
  assert.equal(br.filter((r) => r[0].startsWith('1-130')).reduce((a, r) => a + r[2], 0), 20000);

  // Tagihan: PPN dibulatkan pemasok +50 (≤ toleransi Rp100) → COCOK; selisih 50 seluruhnya ke PPN Masukan.
  const v = await harus('keu', 'POST', `/akuntansi/faktur-pemasok/${f.id}/verifikasi`, {
    items: [{ penerimaan_item_id: giA, qty_tagih: 10, harga_tagih: 10000 }, { penerimaan_item_id: giB, qty_tagih: 5, harga_tagih: 20000 }],
    ppn_tagih: 22050,
    no_faktur_pajak: NSFP3,
    tgl_faktur_pajak: HARI,
  });
  assert.equal(v.status_cocok, 'COCOK');
  const fx = await queryOne('SELECT jurnal_selisih_id FROM faktur_pemasok WHERE id = ?', [f.id]);
  assert.deepEqual((await jurnalBaris(fx.jurnal_selisih_id)).map((r) => [r.kode, Number(r.debit), Number(r.kredit)]), [['1-1404', 50, 0], ['2-1103', 0, 50]]);

  const lap = await call('keu', 'GET', `/akuntansi/faktur-pemasok/ppn-masukan?dari=${HARI}&sampai=${HARI}`);
  assert.equal(lap.status, 200);
  const baris = lap.json.data.find((r) => r.id === f.id);
  assert.ok(baris, 'faktur masuk laporan PPN masukan');
  assert.equal(Number(baris.ppn), 22050);
  assert.equal(Number(baris.ppn_retur), 2200);
  assert.equal(Number(baris.ppn_dikreditkan), 1);
  assert.equal(baris.npwp, '012345678901000');
});
