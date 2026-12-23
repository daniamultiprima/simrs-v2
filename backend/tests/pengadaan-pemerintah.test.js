/**
 * Uji PENGADAAN & ASET PEMERINTAH (N3-19, migrasi 753) — impor pesanan e-Katalog/INAPROC → PO,
 * dan data/ekspor BMN untuk SAKTI/SIMAK-BMN.
 *
 *  INAPROC: deteksi kolom lewat profil, pemetaan produk (faktor) & penyedia, pratinjau per paket,
 *           paket bergalat ditolak (422), tanpa logistik.beli ditolak (403), PO dibuat per paket,
 *           paket yang sama tidak bisa diimpor dua kali (409), boleh diimpor ulang setelah PO dibatalkan,
 *           barang sama berharga beda → galat, kolom wajib hilang → 422, nilai rumus ditolak.
 *  BMN    : validasi kode barang & NUP otomatis/unik (409), mutasi (urut, revert saat hapus, 409 hapus
 *           bukan terakhir), kondisi ber-mutasi tidak bisa diubah langsung (409), ekspor aset & mutasi
 *           (kode satker wajib, aset tanpa BMN → 422, nilai/kondisi per tanggal), impor pemetaan
 *           all-or-nothing + uji coba, izin aset.lihat wajib (403), kode transaksi (404/422).
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/pengadaan-pemerintah.test.js
 * Dilewati bila DB tidak terjangkau / migrasi 753 belum dijalankan / DB_PORT=3306.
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
    await queryOne('SELECT 1 FROM inaproc_profil LIMIT 1');
    await queryOne('SELECT 1 FROM bmn_aset LIMIT 1');
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 753 tidak tersedia' };

const T = Date.now().toString(36).slice(-6).toUpperCase();
const ids = { peran: [], pengguna: [], unit: [], barang: [], pemasok: [], aset: [], po: [] };
const cookies = {};
let server;
let base;
let siap = null;
// Kode barang BMN unik untuk run ini (sub-subkelompok acak) agar NUP tidak bentrok dengan data lain.
const KB = `3.05.99.98.${String(Math.floor(Math.random() * 900) + 100)}`;

async function buatPeran(kode, izin) {
  const r = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, ?)', [`UJPP_${kode}_${T}`, `Uji PP ${kode} ${T}`, JSON.stringify(izin)]);
  ids.peran.push(r.insertId);
  return r.insertId;
}
async function buatPengguna(nama, izin) {
  const peranId = await buatPeran(nama.toUpperCase(), izin);
  const r = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, 'x', ?)", [`ujpp.${nama}.${T}`.toLowerCase(), `Uji ${nama}`, peranId]);
  ids.pengguna.push(r.insertId);
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [r.insertId]);
  cookies[nama] = `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
}
async function call(siapa, method, path, body) {
  const headers = { 'X-Requested-With': 'simrs', Cookie: cookies[siapa] };
  let isi;
  if (body instanceof FormData) isi = body;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    isi = JSON.stringify(body);
  }
  const res = await fetch(base + path, { method, headers, body: isi });
  const teks = await res.text();
  let json = null;
  try {
    json = JSON.parse(teks);
  } catch {
    /* bukan JSON (berkas) */
  }
  return { status: res.status, json, teks, type: res.headers.get('content-type') };
}
const csv = (rows) => rows.map((r) => r.map((v) => (/[",;\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v)).join(';')).join('\r\n');
function form(isiCsv, fields = {}, nama = 'pesanan.csv') {
  const fd = new FormData();
  fd.append('berkas', new Blob([isiCsv], { type: 'text/csv' }), nama);
  for (const [k, v] of Object.entries(fields)) fd.append(k, typeof v === 'string' ? v : JSON.stringify(v));
  return fd;
}

function persiapan() {
  siap ??= (async () => {
    const { createApp } = await import('../src/app.js');
    const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
    cookies.sa = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
    await buatPengguna('beli', ['pengadaan_pemerintah.inaproc', 'logistik.beli', 'logistik.lihat']);
    await buatPengguna('tanpabeli', ['pengadaan_pemerintah.inaproc', 'logistik.lihat']);
    await buatPengguna('bmn', ['pengadaan_pemerintah.bmn', 'aset.lihat']);
    await buatPengguna('bmntanpaaset', ['pengadaan_pemerintah.bmn']);
    ids.gudang = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, 'GUDANG')", [`UJPPG${T}`, `Gudang Uji PP ${T}`])).insertId;
    ids.unit.push(ids.gudang);
    for (const k of ['A', 'B']) {
      const id = (await query("INSERT INTO barang (kode, nama, jenis, satuan, golongan, harga_beli, harga_jual) VALUES (?, ?, 'BMHP', 'Pcs', 'LAINNYA', 1000, 1500)", [`UJPPB${k}${T}`, `Barang Uji PP ${k} ${T}`])).insertId;
      ids.barang.push(id);
      ids[`barang${k}`] = id;
    }
    ids.pemasokId = (await query("INSERT INTO pemasok (kode, nama, kategori) VALUES (?, ?, 'PBF_ALKES')", [`UJPP${T}`, `PT Uji Katalog ${T}`])).insertId;
    ids.pemasok.push(ids.pemasokId);
    // Aset uji bertanggal 1991 → ekspor posisi 1991 hanya memuat aset uji ini.
    for (const [k, tgl, harga, status, lepas] of [['A1', '1991-02-01', 10_000_000, 'AKTIF', null], ['A2', '1991-03-01', 4_000_000, 'DILEPAS', '1991-09-01']]) {
      const id = (await query(
        "INSERT INTO aset_tetap (kode, nama, kelompok, tanggal_perolehan, harga_perolehan, umur_bulan, status, tanggal_pelepasan, merk) VALUES (?, ?, 'ALAT_MEDIS', ?, ?, 60, ?, ?, 'MerkUji')",
        [`UJPP${k}${T}`, `Aset Uji ${k} ${T}`, tgl, harga, status, lepas],
      )).insertId;
      ids.aset.push(id);
      ids[k] = id;
    }
    server = createApp().listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}/api/v1/logistik/pemerintah`;
  })();
  return siap;
}

const PENYEDIA = `PT. Uji Katalog ${T}`;
const HEADER = ['Nomor Paket', 'Tanggal Paket', 'Nama Penyedia', 'ID Produk', 'Nama Produk', 'Kuantitas', 'Satuan', 'Harga Satuan', 'Ongkos Kirim', 'Total Harga'];
const P1 = `EPUR-${T}-1`;
const P2 = `EPUR-${T}-2`;
const berkas = () =>
  csv([
    ['Daftar Pesanan e-Katalog'],
    [],
    HEADER,
    [P1, '05/11/2026', PENYEDIA, `PRD-A-${T}`, 'Kasa steril box', '2', 'Box', '111.000', '25.000', '222.000'],
    [P1, '05/11/2026', PENYEDIA, `PRD-A-${T}`, 'Kasa steril box', '1', 'Box', '111.000', '25.000', '111.000'],
    [P1, '05/11/2026', PENYEDIA, `PRD-B-${T}`, 'Plester', '5', 'Pcs', '2.220', '', '11.100'],
    [P2, '06/11/2026', PENYEDIA, `PRD-X-${T}`, 'Produk belum dipetakan', '1', 'Unit', '50.000', '', '50.000'],
  ]);

test('INAPROC: pratinjau, pemetaan, proses → PO, impor ganda 409, izin & galat', opts, async () => {
  await persiapan();
  const prof = await call('beli', 'GET', '/inaproc/profil');
  assert.equal(prof.status, 200, JSON.stringify(prof.json));
  const profil = prof.json.data.find((p) => p.bawaan);
  assert.ok(profil, 'profil bawaan ada');
  const f0 = { profil_id: String(profil.id), ppn_persen: '11', harga_termasuk_ppn: 'true' };

  // 1) Belum ada pemetaan → semua paket GALAT.
  let cek = await call('beli', 'POST', '/inaproc/periksa', form(berkas(), f0));
  assert.equal(cek.status, 200, JSON.stringify(cek.json));
  assert.equal(cek.json.data.baris_header, 3, 'baris judul terdeteksi di baris ke-3');
  assert.equal(cek.json.data.total_baris, 4);
  assert.equal(cek.json.data.belum_terpetakan, 4);
  assert.ok(cek.json.data.paket.every((p) => p.status === 'GALAT'));
  assert.ok(cek.json.data.paket.find((p) => p.no_paket === P1).galat.some((g) => g.includes('belum dipetakan ke pemasok')));

  // 2) Pemetaan (+ jalur gagal).
  assert.equal((await call('beli', 'POST', '/inaproc/peta-penyedia', { penyedia_nama: '', pemasok_id: ids.pemasokId })).status, 422);
  const pp = await call('beli', 'POST', '/inaproc/peta-penyedia', { penyedia_nama: PENYEDIA, pemasok_id: ids.pemasokId });
  assert.equal(pp.status, 201, JSON.stringify(pp.json));
  assert.equal((await call('beli', 'POST', '/inaproc/peta-penyedia', { penyedia_nama: PENYEDIA.toUpperCase().replace('.', ''), pemasok_id: ids.pemasokId })).status, 409, 'nama penyedia setara dianggap sama');
  const pa = await call('beli', 'POST', '/inaproc/peta-produk', { kode_produk: `PRD-A-${T}`, barang_id: ids.barangA, faktor: 10, nama_produk: 'Kasa steril box' });
  assert.equal(pa.status, 201, JSON.stringify(pa.json));
  assert.equal((await call('beli', 'POST', '/inaproc/peta-produk', { kode_produk: `PRD-A-${T}`, barang_id: ids.barangA })).status, 409);
  assert.equal((await call('beli', 'POST', '/inaproc/peta-produk', { kode_produk: `PRD-B-${T}`, barang_id: ids.barangB, faktor: 0 })).status, 422);
  assert.equal((await call('beli', 'POST', '/inaproc/peta-produk', { kode_produk: '=HYPERLINK(1)', barang_id: ids.barangB })).status, 422);
  const pb = await call('beli', 'POST', '/inaproc/peta-produk', { kode_produk: `PRD-B-${T}`, penyedia: PENYEDIA, barang_id: ids.barangB, faktor: 1 });
  assert.equal(pb.status, 201, JSON.stringify(pb.json));
  assert.equal((await call('beli', 'PATCH', '/inaproc/peta-produk/999999999', { faktor: 2 })).status, 404);

  // 3) Pratinjau ulang: P1 SIAP (barang A digabung: 3 box × 10 = 30 pcs; harga DPP 111.000/1,11/10 = 10.000).
  cek = await call('beli', 'POST', '/inaproc/periksa', form(berkas(), f0));
  assert.equal(cek.status, 200, JSON.stringify(cek.json));
  const p1 = cek.json.data.paket.find((p) => p.no_paket === P1);
  const p2 = cek.json.data.paket.find((p) => p.no_paket === P2);
  assert.equal(p1.status, 'SIAP', JSON.stringify(p1.galat));
  assert.equal(p2.status, 'GALAT');
  const itA = p1.items.find((i) => i.barang_id === ids.barangA);
  assert.equal(itA.qty, 30);
  assert.equal(itA.harga, 10000);
  assert.equal(p1.items.find((i) => i.barang_id === ids.barangB).harga, 2000);
  assert.equal(p1.ongkir, 25000, 'ongkir per paket = nilai terbesar, tidak dijumlah');
  assert.equal(p1.tanggal, '2026-11-05');
  assert.equal(p1.perkiraan_po.subtotal, 310000);

  // 4) Proses: paket bergalat 422, tanpa logistik.beli 403, gudang salah 400/422, berhasil, ganda 409.
  const fp = (paket, extra = {}) => form(berkas(), { ...f0, gudang_id: String(ids.gudang), paket, ...extra });
  assert.equal((await call('beli', 'POST', '/inaproc/proses', fp([P2]))).status, 422);
  assert.equal((await call('beli', 'POST', '/inaproc/proses', fp(['TIDAK-ADA']))).status, 422);
  assert.equal((await call('beli', 'POST', '/inaproc/proses', fp([]))).status, 422);
  assert.equal((await call('tanpabeli', 'POST', '/inaproc/proses', fp([P1]))).status, 403);
  assert.equal((await call('beli', 'POST', '/inaproc/proses', form(berkas(), { ...f0, paket: [P1] }))).status, 422, 'gudang wajib');
  const ok1 = await call('beli', 'POST', '/inaproc/proses', fp([P1]));
  assert.equal(ok1.status, 200, JSON.stringify(ok1.json));
  assert.equal(ok1.json.data.berhasil, 1);
  const h = ok1.json.data.hasil[0];
  assert.equal(h.status, 'BERHASIL');
  ids.po.push(h.po_id);
  const po = await queryOne('SELECT * FROM logistik_po WHERE id = ?', [h.po_id]);
  assert.equal(po.status, 'DRAFT');
  assert.equal(Number(po.pemasok_id), ids.pemasokId);
  assert.equal(Number(po.subtotal), 310000);
  assert.equal(Number(po.ppn), 34100);
  assert.ok(po.catatan.includes(P1) && po.catatan.includes('ongkir'));
  const items = await query('SELECT barang_id, qty, harga FROM logistik_po_item WHERE po_id = ? ORDER BY barang_id', [h.po_id]);
  assert.deepEqual(items.map((i) => [Number(i.barang_id), Number(i.qty), Number(i.harga)]), [[ids.barangA, 30, 10000], [ids.barangB, 5, 2000]]);
  const dua = await call('beli', 'POST', '/inaproc/proses', fp([P1]));
  assert.equal(dua.status, 409, JSON.stringify(dua.json));
  cek = await call('beli', 'POST', '/inaproc/periksa', form(berkas(), f0));
  assert.equal(cek.json.data.paket.find((p) => p.no_paket === P1).status, 'SUDAH_DIIMPOR');

  const riw = await call('beli', 'GET', `/inaproc/riwayat?q=${encodeURIComponent(P1)}`);
  assert.equal(riw.status, 200);
  assert.equal(riw.json.data.length, 1);
  assert.equal(riw.json.data[0].no_po, h.no_po);
  assert.equal((await call('beli', 'GET', '/inaproc/impor')).status, 200);

  // 5) PO dibatalkan → paket boleh diimpor ulang.
  const batal = await fetch(base.replace('/pemerintah', '') + `/po/${h.po_id}/batal`, { method: 'POST', headers: { 'X-Requested-With': 'simrs', Cookie: cookies.beli } });
  assert.equal(batal.status, 200);
  const ulang = await call('beli', 'POST', '/inaproc/proses', fp([P1]));
  assert.equal(ulang.status, 200, JSON.stringify(ulang.json));
  assert.equal(ulang.json.data.hasil[0].status, 'BERHASIL');
  ids.po.push(ulang.json.data.hasil[0].po_id);

  // 6) Barang sama berharga beda → galat paket; kolom wajib hilang → 422; nilai rumus → galat baris.
  const beda = csv([HEADER, [`EPUR-${T}-3`, '', PENYEDIA, `PRD-A-${T}`, '', '1', '', '111.000', '', ''], [`EPUR-${T}-3`, '', PENYEDIA, `PRD-A-${T}`, '', '1', '', '122.100', '', '']]);
  cek = await call('beli', 'POST', '/inaproc/periksa', form(beda, f0));
  assert.equal(cek.status, 200);
  assert.equal(cek.json.data.paket[0].status, 'GALAT');
  assert.ok(cek.json.data.paket[0].galat.some((g) => g.includes('harga berbeda')));
  const tanpaKolom = csv([['Nomor Paket', 'Nama Penyedia', 'Kuantitas'], ['X', 'Y', '1']]);
  const k422 = await call('beli', 'POST', '/inaproc/periksa', form(tanpaKolom, f0));
  assert.equal(k422.status, 422);
  assert.equal(k422.json.error.code, 'KOLOM_TIDAK_DITEMUKAN');
  const rumus = csv([HEADER, [`EPUR-${T}-4`, '', '=1+1', `PRD-A-${T}`, '', '1', '', '1000', '', '']]);
  cek = await call('beli', 'POST', '/inaproc/periksa', form(rumus, f0));
  assert.equal(cek.json.data.bergalat, 1);
  assert.equal((await call('beli', 'POST', '/inaproc/periksa', form(berkas(), { ...f0, ppn_persen: '7' }))).status, 422, 'PPN tidak sah');
  assert.equal((await call('beli', 'POST', '/inaproc/periksa', form('x', f0, 'a.pdf'))).status, 400, 'format berkas');

  // 7) Profil: profil bawaan tidak bisa dihapus; profil tanpa kolom wajib 422.
  assert.equal((await call('beli', 'DELETE', `/inaproc/profil/${profil.id}`)).status, 409);
  assert.equal((await call('beli', 'POST', '/inaproc/profil', { nama: `Uji ${T}`, kolom: { no_paket: ['x'] } })).status, 422);
  const pbaru = await call('beli', 'POST', '/inaproc/profil', { nama: `Uji ${T}`, kolom: Object.fromEntries(['no_paket', 'penyedia', 'kode_produk', 'qty', 'harga_satuan'].map((k) => [k, [k]])) });
  assert.equal(pbaru.status, 201, JSON.stringify(pbaru.json));
  assert.equal((await call('beli', 'DELETE', `/inaproc/profil/${pbaru.json.data.id}`)).status, 200);
  assert.equal((await call('bmn', 'GET', '/inaproc/profil')).status, 403, 'tanpa izin INAPROC');
});

test('BMN: data per aset, mutasi, ekspor SAKTI/SIMAK-BMN, impor pemetaan & izin', opts, async () => {
  await persiapan();
  assert.equal((await call('bmntanpaaset', 'GET', '/bmn/aset')).status, 403, 'wajib izin baca aset');
  const daftar = await call('bmn', 'GET', `/bmn/aset?bmn=belum&q=UJPP`);
  assert.equal(daftar.status, 200, JSON.stringify(daftar.json));
  assert.ok(daftar.json.data.some((a) => a.aset_id === ids.A1));

  // Kode barang tidak sah → 422; NUP otomatis; NUP ganda → 409.
  assert.equal((await call('bmn', 'PUT', `/bmn/aset/${ids.A1}`, { kode_barang: '9.05.01.04.001' })).status, 422);
  assert.equal((await call('bmn', 'PUT', `/bmn/aset/${ids.A1}`, { kode_barang: '3.05.01' })).status, 422);
  assert.equal((await call('bmn', 'PUT', '/bmn/aset/999999999', { kode_barang: KB })).status, 404);
  const s1 = await call('bmn', 'PUT', `/bmn/aset/${ids.A1}`, { kode_barang: KB.replace(/\./g, ''), kondisi: 'B', ruang: 'Poli Umum' });
  assert.equal(s1.status, 200, JSON.stringify(s1.json));
  assert.equal(s1.json.data.kode_barang, KB);
  assert.equal(s1.json.data.nup, 1);
  assert.equal(s1.json.data.merk_tipe, 'MerkUji');
  assert.equal((await call('bmn', 'PUT', `/bmn/aset/${ids.A2}`, { kode_barang: KB, nup: 1 })).status, 409);
  const s2 = await call('bmn', 'PUT', `/bmn/aset/${ids.A2}`, { kode_barang: KB });
  assert.equal(s2.json.data.nup, 2);
  assert.equal((await call('bmn', 'GET', `/bmn/nup-berikut?kode_barang=${KB}`)).json.data.nup, 3);

  // Mutasi: validasi, pencatatan, urutan, kondisi langsung ditolak setelah ada mutasi.
  const m = (b) => call('bmn', 'POST', '/bmn/mutasi', { aset_id: ids.A1, ...b });
  assert.equal((await m({ jenis: 'UBAH_KONDISI', tanggal: '1991-06-01', kondisi_baru: 'B' })).status, 422, 'kondisi sama');
  assert.equal((await m({ jenis: 'UBAH_KONDISI', tanggal: '1990-06-01', kondisi_baru: 'RR' })).status, 422, 'sebelum perolehan');
  assert.equal((await m({ jenis: 'HAPUS', tanggal: '1991-06-01' })).status, 422);
  assert.equal((await m({ jenis: 'UBAH_KONDISI', tanggal: '1991-06-01', kondisi_baru: 'RR', no_dokumen: 'BA-01' })).status, 201);
  assert.equal((await m({ jenis: 'SALDO_AWAL', tanggal: '1991-07-01', nilai: 5 })).status, 409, 'saldo awal harus pertama');
  assert.equal((await m({ jenis: 'PINDAH_LOKASI', tanggal: '1991-05-01', ruang_baru: 'Gudang' })).status, 422, 'tidak berurutan');
  assert.equal((await m({ jenis: 'KOREKSI_NILAI', tanggal: '1991-07-01', nilai: 500000 })).status, 201);
  const pindah = await m({ jenis: 'PINDAH_LOKASI', tanggal: '1991-10-01', kode_lokasi: null, ruang_baru: 'Ruang Tindakan' });
  assert.equal(pindah.status, 201, JSON.stringify(pindah.json));
  assert.equal(pindah.json.data.ruang, 'Ruang Tindakan');
  assert.equal((await call('bmn', 'PUT', `/bmn/aset/${ids.A1}`, { kode_barang: KB, kondisi: 'B' })).status, 409);
  const detail = await call('bmn', 'GET', `/bmn/aset/${ids.A1}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.json.data.mutasi[0].jenis, 'PEROLEHAN');
  assert.equal(detail.json.data.kondisi, 'RR');
  const manual = detail.json.data.mutasi.filter((x) => !x.turunan);
  assert.equal((await call('bmn', 'DELETE', `/bmn/mutasi/${manual[0].id}`)).status, 409, 'hanya mutasi terakhir');
  const hapus = await call('bmn', 'DELETE', `/bmn/mutasi/${manual[2].id}`);
  assert.equal(hapus.status, 200);
  assert.equal(hapus.json.data.ruang, 'Poli Umum', 'pindah ruang dibatalkan → ruang kembali');
  assert.equal((await call('bmn', 'DELETE', `/bmn/aset/${ids.A1}`)).status, 409, 'ada mutasi');

  // Ekspor aset: kode satker wajib (bila Pengaturan SAP kosong), posisi per tanggal.
  const tanpaSatker = await call('bmn', 'GET', '/bmn/ekspor/aset?tanggal=1991-08-15&format=csv');
  if (tanpaSatker.status === 422) assert.equal(tanpaSatker.json.error.code, 'KODE_SATKER_KOSONG');
  const eks = await call('bmn', 'GET', '/bmn/ekspor/aset?tanggal=1991-08-15&format=csv&kode_satker=UJ123');
  assert.equal(eks.status, 200, eks.teks.slice(0, 300));
  assert.ok(eks.type.includes('text/csv'));
  const baris = eks.teks.replace(/^﻿/, '').trim().split(/\r?\n/);
  assert.equal(baris.length, 3, 'judul + 2 aset (A2 belum dilepas pada 15-08-1991)');
  const a1 = baris.find((b) => b.includes(`UJPPA1${T}`));
  assert.ok(a1.includes(KB) && a1.includes('10500000') && a1.includes(',RR,'), a1);
  const akhirTahun = await call('bmn', 'GET', '/bmn/ekspor/aset?tanggal=1991-12-31&format=xlsx&kode_satker=UJ123');
  assert.equal(akhirTahun.status, 200);
  assert.ok(akhirTahun.type.includes('spreadsheetml'));
  assert.equal((await call('bmn', 'GET', '/bmn/ekspor/aset?tanggal=1991-13-01&kode_satker=UJ123')).status, 422);
  assert.equal((await call('bmn', 'GET', '/bmn/ekspor/aset?tanggal=1991-08-15&kode_satker=%3DX')).status, 422);

  // Ekspor mutasi 1991: perolehan A1 & A2, ubah kondisi, koreksi nilai, penghapusan A2 (kode 301, nilai negatif).
  const mut = await call('bmn', 'GET', '/bmn/ekspor/mutasi?dari=1991-01-01&sampai=1991-12-31&format=csv&kode_satker=UJ123');
  assert.equal(mut.status, 200, mut.teks.slice(0, 300));
  const mb = mut.teks.replace(/^﻿/, '').trim().split(/\r?\n/).slice(1);
  assert.equal(mb.length, 5, mut.teks);
  assert.ok(mb[0].includes(',101,') && mb[0].includes('1991-02-01'));
  assert.ok(mb.some((b) => b.includes(',202,') && b.includes(',RR,')));
  assert.ok(mb.some((b) => b.includes(',203,') && b.includes('500000')));
  assert.ok(mb.some((b) => b.includes(',301,') && b.includes('-4000000')));
  assert.equal((await call('bmn', 'GET', '/bmn/ekspor/mutasi?dari=1991-12-31&sampai=1991-01-01&kode_satker=UJ123')).status, 422);
  assert.equal((await call('bmn', 'GET', '/bmn/ekspor/mutasi?dari=1980-01-01&sampai=1980-12-31&kode_satker=UJ123')).status, 404);

  // Aset tanpa BMN pada periode → 422 berisi daftar.
  ids.A3 = (await query("INSERT INTO aset_tetap (kode, nama, kelompok, tanggal_perolehan, harga_perolehan, umur_bulan) VALUES (?, ?, 'INVENTARIS', '1991-04-01', 1000000, 48)", [`UJPPA3${T}`, `Aset Uji A3 ${T}`])).insertId;
  ids.aset.push(ids.A3);
  const kurang = await call('bmn', 'GET', '/bmn/ekspor/aset?tanggal=1991-08-15&kode_satker=UJ123');
  assert.equal(kurang.status, 422);
  assert.equal(kurang.json.error.code, 'BMN_BELUM_LENGKAP');
  assert.ok(kurang.json.error.message.includes(`UJPPA3${T}`));
  assert.ok((await call('bmn', 'GET', '/bmn/kelengkapan?tanggal=1991-08-15')).json.data.some((x) => x.aset_id === ids.A3));

  // Impor pemetaan: satu baris salah → tidak ada yang disimpan; uji coba tidak menyimpan; proses menyimpan.
  const imp = (rows, uji) => {
    const fd = new FormData();
    fd.append('berkas', new Blob([csv([['kode_aset', 'kode_barang', 'nup', 'kondisi', 'kode_lokasi', 'ruang', 'merk_tipe', 'keterangan'], ...rows])], { type: 'text/csv' }), 'bmn.csv');
    fd.append('uji', uji ? 'true' : 'false');
    return call('bmn', 'POST', '/bmn/impor', fd);
  };
  const salah = await imp([[`UJPPA3${T}`, KB, '', 'B', '', 'Ruang A', '', ''], ['TIDAKADA', '123', '', 'X', '', '', '', '']], false);
  assert.equal(salah.status, 422, JSON.stringify(salah.json));
  assert.ok(salah.json.error.details.galat.length >= 1);
  assert.equal(await queryOne('SELECT id FROM bmn_aset WHERE aset_id = ?', [ids.A3]), null);
  const nupBentrok = await imp([[`UJPPA3${T}`, KB, '2', 'B', '', '', '', '']], false);
  assert.equal(nupBentrok.status, 409, JSON.stringify(nupBentrok.json));
  const uji = await imp([[`UJPPA3${T}`, KB, '', 'Rusak Berat', 'L-01', 'Ruang A', '', '']], true);
  assert.equal(uji.status, 200, JSON.stringify(uji.json));
  assert.equal(uji.json.data.tambah, 1);
  assert.equal(await queryOne('SELECT id FROM bmn_aset WHERE aset_id = ?', [ids.A3]), null, 'uji coba tidak menyimpan');
  const nyata = await imp([[`UJPPA3${T}`, KB, '', 'Rusak Berat', 'L-01', 'Ruang A', '', '']], false);
  assert.equal(nyata.status, 200);
  const a3 = await queryOne('SELECT nup, kondisi FROM bmn_aset WHERE aset_id = ?', [ids.A3]);
  assert.deepEqual([Number(a3.nup), a3.kondisi], [3, 'RB']);
  assert.equal((await call('bmn', 'GET', '/bmn/ekspor/aset?tanggal=1991-08-15&format=csv&kode_satker=UJ123')).status, 200);

  // Kode transaksi.
  assert.equal((await call('bmn', 'PUT', '/bmn/kode-transaksi/TIDAK_ADA', { kode: '1', uraian: 'x' })).status, 404);
  assert.equal((await call('bmn', 'PUT', '/bmn/kode-transaksi/PEROLEHAN', { kode: 'ABC', uraian: 'x' })).status, 422);
  const kt = await call('bmn', 'GET', '/bmn/kode-transaksi');
  assert.equal(kt.status, 200);
  assert.equal(kt.json.data[0].jenis, 'SALDO_AWAL');
  assert.equal((await call('bmn', 'GET', '/bmn/impor/templat?format=csv')).status, 200);
});

after(async () => {
  const hapus = async (sql, p) => {
    try {
      await query(sql, p);
    } catch (e) {
      console.error('[bersih]', e.message);
    }
  };
  if (dbOk && siap) {
    await hapus('DELETE FROM inaproc_paket WHERE no_paket LIKE ?', [`EPUR-${T}-%`]);
    if (ids.po.length) {
      await hapus('DELETE FROM logistik_po_item WHERE po_id IN (?)', [ids.po]);
      await hapus('DELETE FROM logistik_po WHERE id IN (?)', [ids.po]);
    }
    if (ids.pengguna.length) await hapus('DELETE FROM inaproc_impor WHERE created_by IN (?)', [ids.pengguna]);
    await hapus('DELETE FROM inaproc_peta_produk WHERE kode_produk LIKE ?', [`PRD-%-${T}`]);
    await hapus('DELETE FROM inaproc_peta_penyedia WHERE pemasok_id IN (?)', [ids.pemasok]);
    await hapus('DELETE FROM inaproc_profil WHERE nama = ?', [`Uji ${T}`]);
    if (ids.aset.length) {
      await hapus('DELETE FROM bmn_mutasi WHERE aset_id IN (?)', [ids.aset]);
      await hapus('DELETE FROM bmn_aset WHERE aset_id IN (?)', [ids.aset]);
      await hapus('DELETE FROM aset_tetap WHERE id IN (?)', [ids.aset]);
    }
    await hapus('DELETE FROM pemasok WHERE id IN (?)', [ids.pemasok]);
    await hapus('DELETE FROM barang WHERE id IN (?)', [ids.barang]);
    if (ids.pengguna.length) {
      await hapus('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
    }
    if (ids.peran.length) await hapus('DELETE FROM peran WHERE id IN (?)', [ids.peran]);
    if (ids.unit.length) await hapus('DELETE FROM unit WHERE id IN (?)', [ids.unit]);
  }
  server?.close();
  await pool.end();
});
