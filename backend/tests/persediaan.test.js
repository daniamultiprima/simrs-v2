/**
 * Sesi stock opname & BA pemusnahan (P2-6, migrasi 830): snapshot saldo buku, mutasi sesudah snapshot tetap utuh
 * (selisih diterapkan, bukan angka mutlak), batch baru saat hitung, wajib terhitung semua, pemisahan tugas
 * (penyusun ≠ penyetuju), saksi eksternal untuk narkotika/psikotropika, qty tidak boleh dobel di BA lain,
 * jurnal otomatis selisih opname & pemusnahan.
 * Jalankan serial terhadap DB uji (port 3307).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, transaction, pingDatabase } = await import('../src/db/pool.js');
const { formatDate } = await import('../src/utils/date.js');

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
const lalu = (n) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return formatDate(d);
};
const depan = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return formatDate(d);
};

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
  const pr = await queryOne("SELECT id, izin FROM peran WHERE kode = 'KEPALA_FARMASI'");
  assert.ok(pr, 'peran KEPALA_FARMASI ada');
  assert.ok(JSON.stringify(pr.izin).includes('persediaan.setujui'), 'migrasi 830 memberi persediaan.setujui');
  const uname = `ujipsd${T}kf`;
  ids.kf = (await query('INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, ?, ?)', [uname, `UJI KEPALA FARMASI ${T}`, await bcrypt.hash('UjiPsd123!', 4), pr.id])).insertId;
  cookies.kf = await tokenUntuk(uname);
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;

  ids.depo = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, 'FARMASI')", [`PSD${T}`, `Depo Uji PSD ${T}`])).insertId;
  const brg = (kode, nama, golongan) =>
    query("INSERT INTO barang (kode, nama, jenis, satuan, golongan, harga_beli) VALUES (?, ?, 'OBAT', 'TAB', ?, 1000)", [kode, nama, golongan]).then((r) => r.insertId);
  ids.a = await brg(`PSDA${T}`, `PSD Parasetamol ${T}`, 'BEBAS');
  ids.n = await brg(`PSDN${T}`, `PSD Kodein ${T}`, 'NARKOTIKA');
  const { masukBatch } = await import('../src/modules/farmasi/stok.service.js');
  await transaction(async (conn) => {
    await masukBatch(conn, { barangId: ids.a, unitId: ids.depo, noBatch: 'B1', expiredAt: depan(300), qty: 100, hargaBeli: 1000, refTipe: 'UJI', keterangan: 'uji' });
    await masukBatch(conn, { barangId: ids.a, unitId: ids.depo, noBatch: 'B2', expiredAt: depan(200), qty: 50, hargaBeli: 1200, refTipe: 'UJI', keterangan: 'uji' });
    await masukBatch(conn, { barangId: ids.n, unitId: ids.depo, noBatch: 'N1', expiredAt: lalu(10), qty: 10, hargaBeli: 5000, refTipe: 'UJI', keterangan: 'uji' });
  });
}
const ready = () => (siap ??= setup());

const call = (who, method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookies[who], 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    json: await r.json(),
  }));
const stok = async (barangId, batch) => Number((await queryOne('SELECT qty FROM stok WHERE barang_id = ? AND unit_id = ? AND no_batch = ?', [barangId, ids.depo, batch]))?.qty ?? NaN);
const tunggu = async (fn, pesan) => {
  for (let i = 0; i < 80; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(pesan);
};

after(async () => {
  if (dbOk && ids.kf) await query('UPDATE pengguna SET aktif = 0 WHERE id = ?', [ids.kf]).catch(() => {});
  server?.close();
  await pool.end();
});

test('Sesi opname: snapshot, mutasi sesudah snapshot utuh, batch baru, pemisahan tugas, jurnal selisih', opts, async () => {
  await ready();
  const buka = await call('admin', 'POST', '/logistik/persediaan/opname', { unit_id: ids.depo, tanggal: HARI, keterangan: 'Opname akhir tahun' });
  assert.equal(buka.status, 201, JSON.stringify(buka.json));
  assert.equal(buka.json.data.jumlah_item, 3);
  const sesi = buka.json.data.id;
  const dobel = await call('admin', 'POST', '/logistik/persediaan/opname', { unit_id: ids.depo, tanggal: HARI });
  assert.equal(dobel.status, 409, 'satu sesi berjalan per unit');

  let det = (await call('admin', 'GET', `/logistik/persediaan/opname/${sesi}`)).json.data;
  const item = (b) => det.items.find((i) => i.no_batch === b);
  assert.equal(Number(item('B1').qty_buku), 100);
  assert.equal(Number(item('B1').harga), 1000);

  // Hitung sebagian → ajukan ditolak.
  const h1 = await call('admin', 'PUT', `/logistik/persediaan/opname/${sesi}/hitung`, { items: [{ item_id: item('B1').id, qty_fisik: 95, catatan: '5 tablet hilang' }, { item_id: item('B2').id, qty_fisik: 50 }] });
  assert.equal(h1.status, 200, JSON.stringify(h1.json));
  const prematur = await call('admin', 'POST', `/logistik/persediaan/opname/${sesi}/ajukan`);
  assert.equal(prematur.status, 409);
  assert.match(prematur.json.error.message, /1 item belum dihitung/);
  assert.equal((await call('admin', 'PUT', `/logistik/persediaan/opname/${sesi}/hitung`, { items: [{ item_id: item('N1').id, qty_fisik: 10 }] })).status, 200);

  // Barang keluar SESUDAH snapshot (10 dari B1) → stok berjalan 90.
  const { kurangiBatch } = await import('../src/modules/farmasi/stok.service.js');
  await transaction((conn) => kurangiBatch(conn, { barangId: ids.a, unitId: ids.depo, noBatch: 'B1', qty: 10, jenis: 'KELUAR', refTipe: 'UJI', keterangan: 'keluar sesudah snapshot' }));
  assert.equal(await stok(ids.a, 'B1'), 90);

  // Batch ditemukan di rak: wajib ED (obat), buku 0.
  const tanpaEd = await call('admin', 'POST', `/logistik/persediaan/opname/${sesi}/item`, { barang_id: ids.a, no_batch: 'B9', qty_fisik: 5 });
  assert.equal(tanpaEd.status, 400, JSON.stringify(tanpaEd.json));
  const baru = await call('admin', 'POST', `/logistik/persediaan/opname/${sesi}/item`, { barang_id: ids.a, no_batch: 'B9', expired_at: depan(400), qty_fisik: 5 });
  assert.equal(baru.status, 201, JSON.stringify(baru.json));
  assert.equal(baru.json.data.qty_buku, 0);
  assert.equal((await call('admin', 'POST', `/logistik/persediaan/opname/${sesi}/item`, { barang_id: ids.a, no_batch: 'B1', qty_fisik: 1 })).status, 409, 'batch yang sudah ada ditolak');

  det = (await call('admin', 'GET', `/logistik/persediaan/opname/${sesi}`)).json.data;
  assert.equal(det.rekap.item_selisih, 2);
  assert.equal(det.rekap.nilai_kurang, 5000);
  assert.equal(det.rekap.nilai_lebih, 6000, 'batch baru dinilai harga beli terakhir barang (B2 = 1.200)');
  assert.equal(Number(det.items.find((i) => i.no_batch === 'B1').gerak_sesudah), -10, 'pergerakan sesudah snapshot ditampilkan');

  assert.equal((await call('admin', 'POST', `/logistik/persediaan/opname/${sesi}/ajukan`)).status, 200);
  // Pengaju tidak boleh menyetujui sendiri (walau superadmin); hitungan terkunci setelah diajukan.
  const sendiri = await call('admin', 'POST', `/logistik/persediaan/opname/${sesi}/setujui`, {});
  assert.equal(sendiri.status, 403, JSON.stringify(sendiri.json));
  assert.equal((await call('admin', 'PUT', `/logistik/persediaan/opname/${sesi}/hitung`, { items: [{ item_id: item('B2').id, qty_fisik: 49 }] })).status, 409);

  // Dikembalikan lalu diajukan lagi.
  assert.equal((await call('kf', 'POST', `/logistik/persediaan/opname/${sesi}/kembalikan`, { alasan: 'cek ulang B1' })).status, 200);
  assert.equal((await call('admin', 'POST', `/logistik/persediaan/opname/${sesi}/ajukan`)).status, 200);
  const ok1 = await call('kf', 'POST', `/logistik/persediaan/opname/${sesi}/setujui`, { catatan: 'sesuai' });
  assert.equal(ok1.status, 200, JSON.stringify(ok1.json));
  assert.equal(ok1.json.data.disesuaikan, 2);
  assert.equal(await stok(ids.a, 'B1'), 85, 'stok berjalan 90 + selisih (95 − 100)');
  assert.equal(await stok(ids.a, 'B2'), 50);
  assert.equal(await stok(ids.a, 'B9'), 5);
  assert.equal(Number((await queryOne('SELECT harga_beli FROM stok WHERE barang_id = ? AND unit_id = ? AND no_batch = ?', [ids.a, ids.depo, 'B9'])).harga_beli), 1200, 'batch baru bernilai');
  const mut = await query("SELECT id FROM stok_mutasi WHERE unit_id = ? AND jenis = 'PENYESUAIAN' AND ref_tipe = 'OPNAME' AND ref_id = ?", [ids.depo, sesi]);
  assert.equal(mut.length, 2);
  // Jurnal selisih opname otomatis.
  const j = await tunggu(
    () => queryOne("SELECT j.id, j.total FROM jurnal j WHERE j.sumber = 'STOK_OPNAME' AND j.status = 'POSTED' AND EXISTS (SELECT 1 FROM akuntansi_stok_jurnal a WHERE a.jurnal_id = j.id AND a.mutasi_id IN (?))", [mut.map((m) => m.id)]).catch(() => null),
    'jurnal STOK_OPNAME tidak terbentuk',
  );
  assert.ok(j);
  // Sesi selesai → bisa buka sesi baru; aksi pada sesi selesai ditolak.
  assert.equal((await call('admin', 'POST', `/logistik/persediaan/opname/${sesi}/batal`, { alasan: 'coba batal' })).status, 409);
});

test('BA pemusnahan: saksi eksternal untuk narkotika, qty tidak dobel, alasan kedaluwarsa dicek, pemisahan tugas', opts, async () => {
  await ready();
  const saksiDalam = [{ nama: 'Apt. Rina', jabatan: 'Apoteker' }, { nama: 'Budi', jabatan: 'Kepala Gudang' }];
  const isi = (items, saksi = saksiDalam) => ({ unit_id: ids.depo, tanggal: HARI, metode: 'INSINERASI', tempat: 'Insinerator RS', saksi, items });

  const kand = await call('admin', 'GET', `/logistik/persediaan/pemusnahan/kandidat?unit_id=${ids.depo}&kedaluwarsa=1`);
  assert.equal(kand.status, 200);
  assert.deepEqual(kand.json.data.map((r) => r.no_batch), ['N1']);

  const belumEd = await call('admin', 'POST', '/logistik/persediaan/pemusnahan', isi([{ barang_id: ids.a, no_batch: 'B2', qty: 5, alasan: 'KEDALUWARSA' }]));
  assert.equal(belumEd.status, 400, JSON.stringify(belumEd.json));
  const kebanyakan = await call('admin', 'POST', '/logistik/persediaan/pemusnahan', isi([{ barang_id: ids.n, no_batch: 'N1', qty: 11, alasan: 'KEDALUWARSA' }]));
  assert.equal(kebanyakan.status, 409);

  const ba = await call('admin', 'POST', '/logistik/persediaan/pemusnahan', isi([{ barang_id: ids.n, no_batch: 'N1', qty: 10, alasan: 'KEDALUWARSA' }, { barang_id: ids.a, no_batch: 'B2', qty: 2, alasan: 'RUSAK', keterangan: 'blister pecah' }]));
  assert.equal(ba.status, 201, JSON.stringify(ba.json));
  const id = ba.json.data.id;
  // BA lain tidak bisa memuat qty yang sama.
  const lain = await call('admin', 'POST', '/logistik/persediaan/pemusnahan', isi([{ barang_id: ids.n, no_batch: 'N1', qty: 1, alasan: 'KEDALUWARSA' }]));
  assert.equal(lain.status, 409, JSON.stringify(lain.json));
  assert.match(lain.json.error.message, /sudah di BA lain/);

  const tanpaDinkes = await call('admin', 'POST', `/logistik/persediaan/pemusnahan/${id}/ajukan`);
  assert.equal(tanpaDinkes.status, 409);
  assert.match(tanpaDinkes.json.error.message, /Dinas Kesehatan/);
  const ubah = await call('admin', 'PUT', `/logistik/persediaan/pemusnahan/${id}`, isi(
    [{ barang_id: ids.n, no_batch: 'N1', qty: 10, alasan: 'KEDALUWARSA' }, { barang_id: ids.a, no_batch: 'B2', qty: 2, alasan: 'RUSAK', keterangan: 'blister pecah' }],
    [...saksiDalam, { nama: 'dr. Sari', jabatan: 'Seksi Farmasi', instansi: 'Dinkes Kota', eksternal: true }],
  ));
  assert.equal(ubah.status, 200, JSON.stringify(ubah.json));
  assert.equal((await call('admin', 'POST', `/logistik/persediaan/pemusnahan/${id}/ajukan`)).status, 200);
  assert.equal((await call('admin', 'PUT', `/logistik/persediaan/pemusnahan/${id}`, isi([{ barang_id: ids.n, no_batch: 'N1', qty: 1, alasan: 'KEDALUWARSA' }]))).status, 409, 'diajukan → terkunci');
  assert.equal((await call('admin', 'POST', `/logistik/persediaan/pemusnahan/${id}/setujui`, {})).status, 403, 'pengaju tidak boleh menyetujui');

  const det = (await call('kf', 'GET', `/logistik/persediaan/pemusnahan/${id}`)).json.data;
  assert.equal(det.ada_khusus, true);
  assert.equal(det.nilai, 52400);

  const ok1 = await call('kf', 'POST', `/logistik/persediaan/pemusnahan/${id}/setujui`, {});
  assert.equal(ok1.status, 200, JSON.stringify(ok1.json));
  assert.equal(await stok(ids.n, 'N1'), 0);
  assert.equal(await stok(ids.a, 'B2'), 48);
  const mut = await query("SELECT id FROM stok_mutasi WHERE unit_id = ? AND jenis = 'RUSAK_EXPIRED' AND ref_tipe = 'PEMUSNAHAN' AND ref_id = ?", [ids.depo, id]);
  assert.equal(mut.length, 2);
  await tunggu(
    () => queryOne("SELECT j.id FROM jurnal j WHERE j.sumber = 'STOK_PEMUSNAHAN' AND j.status = 'POSTED' AND EXISTS (SELECT 1 FROM akuntansi_stok_jurnal a WHERE a.jurnal_id = j.id AND a.mutasi_id IN (?))", [mut.map((m) => m.id)]).catch(() => null),
    'jurnal STOK_PEMUSNAHAN tidak terbentuk',
  );

  // Pelaksanaan di masa depan tidak bisa disetujui.
  const nanti = await call('admin', 'POST', '/logistik/persediaan/pemusnahan', { ...isi([{ barang_id: ids.a, no_batch: 'B2', qty: 1, alasan: 'RUSAK' }]), tanggal: depan(3), metode: 'PIHAK_KETIGA' });
  assert.equal(nanti.status, 201);
  const tanpaPihak = await call('admin', 'POST', `/logistik/persediaan/pemusnahan/${nanti.json.data.id}/ajukan`);
  assert.equal(tanpaPihak.status, 409, 'pihak ketiga wajib');
  assert.match(tanpaPihak.json.error.message, /pihak ketiga/i);
});
