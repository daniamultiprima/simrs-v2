/**
 * P2-4 (migrasi 828): kas kecil / imprest — bon, batas & saldo, pengisian kembali (maker-checker), opname.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test --test-concurrency=1 tests/kas-kecil.test.js
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');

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
const hariIni = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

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
  const uname = `ujikk${T}keu`;
  ids.keu = (await query('INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, ?, ?)', [uname, `UJI KK KEU ${T}`, await bcrypt.hash('UjiKk123!', 4), pr.id])).insertId;
  cookies.keu = await tokenUntuk(uname);
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
  ids.bank = (await queryOne("SELECT id FROM rekening_kas WHERE kode = 'BANK-1'")).id;
  ids.beban = (await queryOne("SELECT id FROM akun WHERE kode = '5-2101'")).id;
  // Akun & rekening kas kecil khusus uji (satu akun kas = satu rekening).
  const induk = await queryOne("SELECT id FROM akun WHERE kode = '1-11'");
  ids.akunKk = (await query(
    "INSERT INTO akun (kode, nama, induk_id, level, tipe, saldo_normal, kategori, arus_kas, is_header) VALUES (?, ?, ?, 4, 'ASET', 'D', 'ASET_LANCAR', 'KAS', 0)",
    [`1-19${T.slice(-2)}${T.slice(0, 2)}`, `Kas Kecil Uji ${T}`, induk.id],
  )).insertId;
  ids.rekKk = (await query("INSERT INTO rekening_kas (kode, nama, jenis, akun_id) VALUES (?, ?, 'KAS', ?)", [`KK${T}`, `Kas Kecil Uji ${T}`, ids.akunKk])).insertId;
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
const detail = async () => (await call('keu', 'GET', `/akuntansi/kas-kecil/${ids.kk}`)).json.data;

after(async () => {
  if (dbOk && siap) {
    await query('UPDATE pengguna SET aktif = 0 WHERE id = ?', [ids.keu]).catch(() => {});
    await query('UPDATE kas_kecil SET aktif = 0 WHERE id = ?', [ids.kk ?? 0]).catch(() => {});
    if (setelanAwal) await query("REPLACE INTO akuntansi_pengaturan (kunci, nilai) VALUES ('persetujuan', ?)", [JSON.stringify(setelanAwal.nilai)]).catch(() => {});
  }
  server?.close();
  await pool.end();
});

test('Bentuk kas kecil: validasi rekening & batas, pengisian awal = dana tetap', opts, async () => {
  await ready();
  const bukanKas = await call('admin', 'POST', '/akuntansi/kas-kecil', { rekening_id: ids.bank, nama: 'Salah', dana_tetap: 1_000_000, rekening_sumber_id: ids.bank });
  assert.equal(bukanKas.status, 400);
  const batasBesar = await call('admin', 'POST', '/akuntansi/kas-kecil', { rekening_id: ids.rekKk, nama: 'Salah', dana_tetap: 1_000_000, batas_transaksi: 2_000_000, rekening_sumber_id: ids.bank });
  assert.equal(batasBesar.status, 400);
  const sumberSama = await call('admin', 'POST', '/akuntansi/kas-kecil', { rekening_id: ids.rekKk, nama: 'Salah', dana_tetap: 1_000_000, rekening_sumber_id: ids.rekKk });
  assert.equal(sumberSama.status, 400);
});

test('Siklus imprest: isi awal, bon, batas & saldo, pengisian kembali disetujui pengguna lain', opts, async () => {
  await ready();
  const r = await call('admin', 'POST', '/akuntansi/kas-kecil', { rekening_id: ids.rekKk, nama: `Kas Kecil Uji ${T}`, dana_tetap: 2_000_000, batas_transaksi: 500_000, rekening_sumber_id: ids.bank });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  ids.kk = r.json.data.id;
  assert.equal((await call('admin', 'POST', '/akuntansi/kas-kecil', { rekening_id: ids.rekKk, nama: 'dobel', dana_tetap: 1, rekening_sumber_id: ids.bank })).status, 409);

  // Saldo 0 → bon ditolak.
  assert.equal((await call('keu', 'POST', `/akuntansi/kas-kecil/${ids.kk}/keluar`, { tanggal: hariIni, akun_lawan_id: ids.beban, jumlah: 10_000, keterangan: 'ATK' })).status, 409);
  // Pengisian awal = dana tetap (pembentukan dana).
  const aj = await call('keu', 'POST', `/akuntansi/kas-kecil/${ids.kk}/pengisian`, { tanggal: hariIni });
  assert.equal(aj.status, 201, JSON.stringify(aj.json));
  assert.equal(aj.json.data.jumlah_isi, 2_000_000);
  assert.equal((await call('keu', 'POST', `/akuntansi/kas-kecil/${ids.kk}/pengisian`, { tanggal: hariIni })).status, 409, 'satu pengajuan menunggu');
  assert.equal((await call('keu', 'POST', `/akuntansi/kas-kecil/pengisian/${aj.json.data.id}/setujui`, {})).status, 403, 'pengaju tidak boleh menyetujui');
  const st = await call('admin', 'POST', `/akuntansi/kas-kecil/pengisian/${aj.json.data.id}/setujui`, {});
  assert.equal(st.status, 200, JSON.stringify(st.json));
  assert.equal((await detail()).saldo_buku, 2_000_000);

  // Bon: di atas batas → 409; normal → BKK + jurnal Dr beban / Cr kas kecil.
  assert.equal((await call('keu', 'POST', `/akuntansi/kas-kecil/${ids.kk}/keluar`, { tanggal: hariIni, akun_lawan_id: ids.beban, jumlah: 500_001, keterangan: 'besar' })).status, 409);
  const b1 = await call('keu', 'POST', `/akuntansi/kas-kecil/${ids.kk}/keluar`, { tanggal: hariIni, akun_lawan_id: ids.beban, jumlah: 150_000, keterangan: 'ATK', pihak: 'Toko A' });
  assert.equal(b1.status, 201, JSON.stringify(b1.json));
  assert.match(b1.json.data.no_bukti, /^BKK-/);
  const b2 = await call('keu', 'POST', `/akuntansi/kas-kecil/${ids.kk}/keluar`, { tanggal: hariIni, akun_lawan_id: ids.beban, jumlah: 350_000, keterangan: 'Konsumsi rapat' });
  assert.equal(b2.status, 201);
  // Kas keluar dari rekening kas kecil lewat menu Kas & Bank juga menjadi bon (batas berlaku).
  assert.equal((await call('keu', 'POST', '/akuntansi/kas', { jenis: 'KELUAR', tanggal: hariIni, rekening_id: ids.rekKk, akun_lawan_id: ids.beban, jumlah: 600_000, keterangan: 'lewat kas bank' })).status, 409);
  const b3 = await call('keu', 'POST', '/akuntansi/kas', { jenis: 'KELUAR', tanggal: hariIni, rekening_id: ids.rekKk, akun_lawan_id: ids.beban, jumlah: 100_000, keterangan: 'lewat kas bank' });
  assert.equal(b3.status, 201, JSON.stringify(b3.json));
  let d = await detail();
  assert.equal(d.saldo_buku, 1_400_000);
  assert.equal(d.bon_belum_diganti, 3);
  assert.equal(d.perlu_diisi, 600_000);

  // Ajukan pengisian → bon diklaim; satu bon dibatalkan sebelum disetujui → dilepas, pengisian = dana tetap − saldo.
  const p = await call('keu', 'POST', `/akuntansi/kas-kecil/${ids.kk}/pengisian`, { tanggal: hariIni, catatan: 'minggu 1' });
  assert.equal(p.status, 201);
  assert.equal(p.json.data.jumlah_bukti, 3);
  assert.equal(p.json.data.total_bukti, 600_000);
  assert.equal((await detail()).bon_belum_diganti, 0);
  const jb3 = (await queryOne('SELECT jurnal_id FROM transaksi_kas WHERE id = ?', [b3.json.data.id])).jurnal_id;
  assert.equal((await call('admin', 'POST', `/akuntansi/jurnal/${jb3}/batal`, { alasan: 'salah catat' })).status, 200);
  const ok = await call('admin', 'POST', `/akuntansi/kas-kecil/pengisian/${p.json.data.id}/setujui`, { catatan: 'ok' });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.data.jumlah_isi, 500_000);
  const rekap = (await call('keu', 'GET', `/akuntansi/kas-kecil/pengisian/${p.json.data.id}`)).json.data;
  assert.equal(rekap.status, 'DISETUJUI');
  assert.equal(rekap.bon.length, 2);
  assert.equal(Number(rekap.total_bukti), 500_000);
  assert.match(rekap.no_transfer, /^TRF-/);
  d = await detail();
  assert.equal(d.saldo_buku, 2_000_000);
  assert.equal(d.perlu_diisi, 0);
  // Saldo penuh → tidak perlu diisi.
  assert.equal((await call('keu', 'POST', `/akuntansi/kas-kecil/${ids.kk}/pengisian`, { tanggal: hariIni })).status, 409);
});

test('Tolak & batal pengisian melepas bon; opname selisih → jurnal DIAJUKAN', opts, async () => {
  await ready();
  await call('keu', 'POST', `/akuntansi/kas-kecil/${ids.kk}/keluar`, { tanggal: hariIni, akun_lawan_id: ids.beban, jumlah: 200_000, keterangan: 'Bensin' });
  const p = await call('keu', 'POST', `/akuntansi/kas-kecil/${ids.kk}/pengisian`, { tanggal: hariIni });
  assert.equal(p.status, 201);
  assert.equal((await call('keu', 'POST', `/akuntansi/kas-kecil/pengisian/${p.json.data.id}/tolak`, { catatan: 'nota kurang' })).status, 403, 'pengaju tidak boleh menolak');
  assert.equal((await call('admin', 'POST', `/akuntansi/kas-kecil/pengisian/${p.json.data.id}/tolak`, { catatan: 'nota kurang' })).status, 200);
  assert.equal((await detail()).bon_belum_diganti, 1);
  const p2 = await call('keu', 'POST', `/akuntansi/kas-kecil/${ids.kk}/pengisian`, { tanggal: hariIni });
  assert.equal((await call('keu', 'POST', `/akuntansi/kas-kecil/pengisian/${p2.json.data.id}/batal`, { catatan: 'diajukan ulang nanti' })).status, 200);
  assert.equal((await detail()).bon_belum_diganti, 1);

  // Opname: saldo 1.800.000, fisik 1.790.000 → selisih kurang 10.000 dijurnal DIAJUKAN.
  const salahPecahan = await call('keu', 'POST', `/akuntansi/kas-kecil/${ids.kk}/opname`, { tanggal: hariIni, fisik: 1_790_000, pecahan: { 100000: 17 } });
  assert.equal(salahPecahan.status, 400);
  const o = await call('keu', 'POST', `/akuntansi/kas-kecil/${ids.kk}/opname`, { tanggal: hariIni, fisik: 1_790_000, pecahan: { 100000: 17, 50000: 1, 20000: 2 }, catatan: 'uang kurang' });
  assert.equal(o.status, 201, JSON.stringify(o.json));
  assert.equal(o.json.data.selisih, -10_000);
  const j = await queryOne('SELECT status, sumber FROM jurnal WHERE id = ?', [o.json.data.jurnal.id]);
  assert.deepEqual(j, { status: 'DIAJUKAN', sumber: 'OPNAME_KAS_KECIL' });
  assert.equal((await detail()).saldo_buku, 1_800_000, 'belum berpengaruh sebelum disetujui');
  assert.equal((await call('admin', 'POST', `/akuntansi/jurnal/${o.json.data.jurnal.id}/setujui`, {})).status, 200);
  assert.equal((await detail()).saldo_buku, 1_790_000);
  // Opname cocok → tanpa jurnal.
  const o2 = await call('keu', 'POST', `/akuntansi/kas-kecil/${ids.kk}/opname`, { tanggal: hariIni, fisik: 1_790_000 });
  assert.equal(o2.json.data.selisih, 0);
  assert.equal(o2.json.data.jurnal, null);
});

test('Persetujuan KAS_KELUAR: bon di atas batas persetujuan diajukan; dijalankan sebagai bon kas kecil', opts, async () => {
  await ready();
  assert.equal((await call('admin', 'PUT', '/akuntansi/pengaturan/persetujuan', { kas_keluar: 50_000, bayar_hutang: 0, po_logistik: 0, diskon_kasir: 0 })).status, 200);
  try {
    const b = await call('keu', 'POST', `/akuntansi/kas-kecil/${ids.kk}/keluar`, { tanggal: hariIni, akun_lawan_id: ids.beban, jumlah: 75_000, keterangan: 'Servis printer' });
    assert.equal(b.status, 202, JSON.stringify(b.json));
    const st = await call('admin', 'POST', `/persetujuan/${b.json.data.pengajuan_id}/setujui`, {});
    assert.equal(st.status, 200, JSON.stringify(st.json));
    const t = await queryOne('SELECT kas_kecil_id, pengisian_id FROM transaksi_kas WHERE no_bukti = ?', [st.json.data.hasil.no_bukti]);
    assert.deepEqual(t, { kas_kecil_id: ids.kk, pengisian_id: null });
  } finally {
    await query("DELETE FROM akuntansi_pengaturan WHERE kunci = 'persetujuan'");
  }
});
