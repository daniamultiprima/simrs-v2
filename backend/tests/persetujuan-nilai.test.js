/**
 * Persetujuan berbasis nilai (modules/persetujuan, migrasi 824): kas keluar, bayar utang, PO logistik, diskon kasir.
 *   - batas 0 (bawaan) → aksi langsung jalan (perilaku lama);
 *   - di atas batas → 202 + pengajuan, aksi BELUM jalan; satu pengajuan menunggu per objek;
 *   - pengaju tidak boleh menyetujui sendiri; penyetuju wajib berizin sesuai jenis;
 *   - disetujui → aksi asli dijalankan (dibuat atas nama pengaju); gagal validasi ulang → tetap DIAJUKAN;
 *   - tolak / batal tanpa efek.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/persetujuan-nilai.test.js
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
const T = Date.now().toString().slice(-6);
const ids = {};
const cookies = {};
let siap = null;
let setelanAwal;
const hariIni = new Date().toISOString().slice(0, 10);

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
  ids.admin = (await queryOne("SELECT id FROM pengguna WHERE username = 'admin'")).id;
  const bcrypt = (await import('bcryptjs')).default;
  const pr = await queryOne("SELECT id FROM peran WHERE kode = 'KEUANGAN'");
  const uname = `ujipsn${T}keu`;
  ids.keu = (await query('INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, ?, ?)', [uname, `UJI PSN KEU ${T}`, await bcrypt.hash('UjiPsn123!', 4), pr.id])).insertId;
  cookies.keu = await tokenUntuk(uname);
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
  ids.bank = (await queryOne("SELECT id FROM rekening_kas WHERE kode = 'BANK-1'")).id;
  ids.beban = (await queryOne("SELECT id FROM akun WHERE kode = '5-2101'")).id;
  ids.akunHutang = (await queryOne("SELECT id FROM akun WHERE kode = '2-1101'")).id;
  setelanAwal = await queryOne("SELECT nilai FROM akuntansi_pengaturan WHERE kunci = 'persetujuan'");
  await query("DELETE FROM akuntansi_pengaturan WHERE kunci = 'persetujuan'");
}
const ready = () => (siap ??= setup());
const call = (who, method, path, body) =>
  fetch(`${base}${path}`, {
    method,
    headers: { Cookie: cookies[who], 'X-Requested-With': 'simrs', 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: body ? JSON.stringify(body) : undefined,
  }).then(async (r) => ({ status: r.status, json: await r.json() }));

const aturBatas = (b) => call('admin', 'PUT', '/akuntansi/pengaturan/persetujuan', { kas_keluar: 0, bayar_hutang: 0, po_logistik: 0, diskon_kasir: 0, ...b });
const pengajuan = (no) => queryOne('SELECT * FROM persetujuan_nilai WHERE no_pengajuan = ?', [no]);

after(async () => {
  if (dbOk && siap) {
    await query('UPDATE pengguna SET aktif = 0 WHERE id = ?', [ids.keu]).catch(() => {});
    if (setelanAwal) await query("REPLACE INTO akuntansi_pengaturan (kunci, nilai) VALUES ('persetujuan', ?)", [JSON.stringify(setelanAwal.nilai)]).catch(() => {});
    else await query("DELETE FROM akuntansi_pengaturan WHERE kunci = 'persetujuan'").catch(() => {});
  }
  server?.close();
  await pool.end();
});

test('Kas keluar: batas 0 langsung; di atas batas diajukan → maker–checker → disetujui dijalankan atas nama pengaju', opts, async () => {
  await ready();
  const isi = (jumlah, ket) => ({ jenis: 'KELUAR', tanggal: hariIni, rekening_id: ids.bank, akun_lawan_id: ids.beban, jumlah, keterangan: `UJIPSN ${T} ${ket}`, pihak: 'CV Uji' });
  // Bawaan nonaktif → langsung.
  const a = await call('keu', 'POST', '/akuntansi/kas', isi(5_000_000, 'langsung'));
  assert.equal(a.status, 201, JSON.stringify(a.json));
  assert.ok(a.json.data.no_bukti.startsWith('BKK'));

  assert.equal((await aturBatas({ kas_keluar: 1_000_000 })).status, 200);
  // ≤ batas → langsung; MASUK berapa pun → langsung.
  assert.equal((await call('keu', 'POST', '/akuntansi/kas', isi(1_000_000, 'pas batas'))).status, 201);
  assert.equal((await call('keu', 'POST', '/akuntansi/kas', { ...isi(9_000_000, 'masuk'), jenis: 'MASUK' })).status, 201);
  // > batas → 202, belum ada transaksi.
  const nKas = async () => Number((await queryOne('SELECT COUNT(*) AS n FROM transaksi_kas WHERE keterangan LIKE ?', [`UJIPSN ${T}%`])).n);
  const sebelum = await nKas();
  const b = await call('keu', 'POST', '/akuntansi/kas', isi(2_500_000, 'besar'));
  assert.equal(b.status, 202, JSON.stringify(b.json));
  assert.equal(b.json.data.menunggu_persetujuan, true);
  assert.equal(await nKas(), sebelum, 'aksi belum dijalankan');
  const p = await pengajuan(b.json.data.no_pengajuan);
  assert.equal(p.jenis, 'KAS_KELUAR');
  assert.equal(Number(p.nominal), 2500000);
  assert.equal(Number(p.batas), 1000000);

  // Kotak masuk: admin (penyetuju) melihat & boleh memutus; pengaju melihat miliknya tetapi tidak boleh memutus.
  const inbox = await call('admin', 'GET', '/persetujuan?status=DIAJUKAN&jenis=KAS_KELUAR');
  const baris = inbox.json.data.find((x) => x.id === p.id);
  assert.ok(baris?.boleh_putus);
  const milik = await call('keu', 'GET', '/persetujuan?status=DIAJUKAN');
  assert.equal(milik.json.data.find((x) => x.id === p.id)?.boleh_putus, false);
  const rk = await call('admin', 'GET', '/persetujuan/ringkasan');
  assert.ok(rk.json.data.menunggu >= 1);

  // KEUANGAN (pengaju; juga tanpa akuntansi.setujui) → 403.
  assert.equal((await call('keu', 'POST', `/persetujuan/${p.id}/setujui`, {})).status, 403);
  const st = await call('admin', 'POST', `/persetujuan/${p.id}/setujui`, { catatan: 'ok' });
  assert.equal(st.status, 200, JSON.stringify(st.json));
  assert.ok(st.json.data.hasil.no_bukti.startsWith('BKK'));
  const tk = await queryOne('SELECT created_by, jumlah FROM transaksi_kas WHERE id = ?', [st.json.data.hasil.transaksi_kas_id]);
  assert.equal(Number(tk.created_by), ids.keu, 'dibuat atas nama pengaju');
  assert.equal(Number(tk.jumlah), 2500000);
  // Disetujui dua kali → 409.
  assert.equal((await call('admin', 'POST', `/persetujuan/${p.id}/setujui`, {})).status, 409);

  // Tolak & batal tanpa efek.
  const c = await call('keu', 'POST', '/akuntansi/kas', isi(3_000_000, 'ditolak'));
  const pc = await pengajuan(c.json.data.no_pengajuan);
  assert.equal((await call('admin', 'POST', `/persetujuan/${pc.id}/tolak`, { catatan: 'tanpa nota' })).status, 200);
  const d = await call('keu', 'POST', '/akuntansi/kas', isi(3_000_000, 'ditarik'));
  const pd = await pengajuan(d.json.data.no_pengajuan);
  assert.equal((await call('keu', 'POST', `/persetujuan/${pd.id}/batal`, { catatan: 'salah input' })).status, 200);
  assert.equal((await call('admin', 'POST', `/persetujuan/${pd.id}/setujui`, {})).status, 409);
  assert.equal(await nKas(), sebelum + 1, 'hanya yang disetujui yang tercatat');
});

test('Bayar utang: diajukan, satu pengajuan per utang, validasi ulang saat disetujui', opts, async () => {
  await ready();
  await aturBatas({ bayar_hutang: 1_000_000 });
  const hid = (await query(
    "INSERT INTO hutang (no_hutang, sumber, pemasok, akun_id, tanggal, jatuh_tempo, nominal) VALUES (?, 'MANUAL', 'PT UJI PSN', ?, ?, ?, 4000000)",
    [`UJIPSN-H-${T}`, ids.akunHutang, hariIni, hariIni],
  )).insertId;
  const bayar = (jumlah) => call('keu', 'POST', `/akuntansi/hutang/${hid}/bayar`, { tanggal: hariIni, jumlah, rekening_id: ids.bank, referensi: `TRF-${T}` });
  const a = await bayar(3_000_000);
  assert.equal(a.status, 202, JSON.stringify(a.json));
  assert.equal(Number((await queryOne('SELECT terbayar FROM hutang WHERE id = ?', [hid])).terbayar), 0);
  // Pengajuan kedua untuk utang yang sama → 409.
  const dobel = await bayar(2_000_000);
  assert.equal(dobel.status, 409, JSON.stringify(dobel.json));
  // Sementara itu sebagian dibayar (≤ batas) → sisa 3.500.000 masih cukup.
  assert.equal((await bayar(500_000)).status, 200);
  const p = await pengajuan(a.json.data.no_pengajuan);
  const st = await call('admin', 'POST', `/persetujuan/${p.id}/setujui`, {});
  assert.equal(st.status, 200, JSON.stringify(st.json));
  const h = await queryOne('SELECT terbayar, status FROM hutang WHERE id = ?', [hid]);
  assert.equal(Number(h.terbayar), 3500000);
  const pb = await queryOne('SELECT created_by FROM hutang_pembayaran WHERE hutang_id = ? AND jumlah = 3000000', [hid]);
  assert.equal(Number(pb.created_by), ids.keu);

  // Validasi ulang: diajukan 400.000? (≤ batas langsung). Ajukan 1.200.000 lalu sisa berkurang → persetujuan gagal, tetap DIAJUKAN.
  await aturBatas({ bayar_hutang: 100_000 });
  const b = await bayar(500_000);
  assert.equal(b.status, 202);
  await aturBatas({ bayar_hutang: 0 });
  assert.equal((await call('keu', 'POST', `/akuntansi/hutang/${hid}/bayar`, { tanggal: hariIni, jumlah: 200_000, rekening_id: ids.bank })).status, 200);
  // sisa sekarang 300.000 < 500.000 diajukan.
  const pb2 = await pengajuan(b.json.data.no_pengajuan);
  const gagal = await call('admin', 'POST', `/persetujuan/${pb2.id}/setujui`, {});
  assert.equal(gagal.status, 409, JSON.stringify(gagal.json));
  assert.match(gagal.json.error.message, /melebihi sisa/);
  assert.equal((await pengajuan(b.json.data.no_pengajuan)).status, 'DIAJUKAN');
  assert.equal((await call('admin', 'POST', `/persetujuan/${pb2.id}/tolak`, { catatan: 'sisa sudah berubah' })).status, 200);
});

test('PO logistik: terbitkan di atas batas → tetap DRAFT sampai disetujui penyetuju berizin logistik.setujui', opts, async () => {
  await ready();
  await aturBatas({ po_logistik: 10_000_000 });
  const pemasok = (await queryOne('SELECT id FROM pemasok LIMIT 1')).id;
  const gudang = (await queryOne("SELECT id FROM unit WHERE aktif = 1 LIMIT 1")).id;
  const po = (await query(
    "INSERT INTO logistik_po (no_po, pemasok_id, gudang_id, tanggal, total, status, created_by) VALUES (?, ?, ?, ?, 25000000, 'DRAFT', ?)",
    [`UJIPSN-PO-${T}`, pemasok, gudang, hariIni, ids.keu],
  )).insertId;
  const pengadaan = await import('../src/modules/logistik/pengadaan.service.js');
  const r = await pengadaan.terbitkanPO(po, { id: ids.keu });
  assert.equal(r.menunggu_persetujuan, true);
  assert.equal((await queryOne('SELECT status FROM logistik_po WHERE id = ?', [po])).status, 'DRAFT');
  const p = await pengajuan(r.no_pengajuan);
  // KEUANGAN tidak berizin logistik.setujui → 403 (selain itu juga pengaju).
  assert.equal((await call('keu', 'POST', `/persetujuan/${p.id}/setujui`, {})).status, 403);
  const st = await call('admin', 'POST', `/persetujuan/${p.id}/setujui`, {});
  assert.equal(st.status, 200, JSON.stringify(st.json));
  const s = await queryOne('SELECT status, diterbitkan_by FROM logistik_po WHERE id = ?', [po]);
  assert.equal(s.status, 'DITERBITKAN');
  assert.equal(Number(s.diterbitkan_by), ids.keu);
  await query("UPDATE logistik_po SET status = 'BATAL' WHERE id = ?", [po]);
});

test('Diskon kasir: naik di atas batas → 202, tagihan tidak berubah; disetujui pemegang kasir.diskon_setuju', opts, async () => {
  await ready();
  await aturBatas({ diskon_kasir: 100_000 });
  const pasienId = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, 'P', '1991-01-01')", [`P${T}9`, `UJIPSN PASIEN ${T}`])).insertId;
  const unit = (await queryOne("SELECT id FROM unit WHERE jenis = 'POLI' AND aktif = 1 LIMIT 1")).id;
  const kid = (await query("INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status) VALUES (?, ?, 'RJ', ?, 1, 'TERDAFTAR')", [`UJIPSN-${T}`, pasienId, unit])).insertId;
  const { addItem } = await import('../src/modules/billing/billing.core.js');
  const tid = await transaction((conn) => addItem(conn, { kunjunganId: kid, sumber: 'ADMINISTRASI', deskripsi: 'UJI PSN', qty: 1, harga: 1_000_000, refTipe: 'kunjungan_admin', refId: kid }));
  // ≤ batas → langsung.
  assert.equal((await call('admin', 'PATCH', `/billing/tagihan/${tid}/diskon`, { diskon: 100_000, alasan: 'karyawan' })).status, 200);
  const d = await call('admin', 'PATCH', `/billing/tagihan/${tid}/diskon`, { diskon: 300_000, alasan: 'pasien tidak mampu' });
  assert.equal(d.status, 202, JSON.stringify(d.json));
  assert.equal(Number((await queryOne('SELECT diskon FROM tagihan WHERE id = ?', [tid])).diskon), 100000, 'belum berubah');
  // Menurunkan diskon tidak perlu persetujuan.
  assert.equal((await call('admin', 'PATCH', `/billing/tagihan/${tid}/diskon`, { diskon: 50_000 })).status, 200);
  const p = await pengajuan(d.json.data.persetujuan.no_pengajuan);
  // Pengaju admin tidak boleh menyetujui sendiri; KEUANGAN berizin kasir.diskon_setuju.
  assert.equal((await call('admin', 'POST', `/persetujuan/${p.id}/setujui`, {})).status, 403);
  const st = await call('keu', 'POST', `/persetujuan/${p.id}/setujui`, {});
  assert.equal(st.status, 200, JSON.stringify(st.json));
  assert.equal(Number((await queryOne('SELECT diskon FROM tagihan WHERE id = ?', [tid])).diskon), 300000);
  await query("UPDATE kunjungan SET status = 'BATAL' WHERE id = ?", [kid]).catch(() => {});
});
