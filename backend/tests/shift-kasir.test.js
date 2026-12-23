/**
 * SHIFT KASIR — buka (modal), cap shift pada pembayaran/deposit/pembatalan, tutup (hitung fisik, selisih dijurnal),
 * buka kembali (jurnal selisih dibalik), setor ke bank (TRANSFER kas → bank), wajib shift, bukti kas.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/shift-kasir.test.js
 * Dilewati otomatis bila DB tidak terjangkau. Data uji berawalan "UJISHF".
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
let n = 0;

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
  const hash = await bcrypt.hash('UjiShift123!', 4);
  for (const [key, peran] of [['KASIR', 'KASIR'], ['KASIR2', 'KASIR'], ['KEUANGAN', 'KEUANGAN']]) {
    const pr = await queryOne('SELECT id FROM peran WHERE kode = ?', [peran]);
    const uname = `ujishf${T}${key.toLowerCase()}`;
    const r = await query('INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, ?, ?)', [uname, `UJI ${key} ${T}`, hash, pr.id]);
    ids[key] = r.insertId;
    cookies[key] = await tokenUntuk(uname);
  }
  // Peran KASIR bawaan seed: kasir.bayar, kasir.final (+ kasir.batal untuk uji pembatalan diberikan ke admin).
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
  ids.unit = (await query("INSERT INTO unit (kode, nama, jenis, prefix_antrean) VALUES (?, 'Poli Uji SHF', 'POLI', 'S')", [`UJISHF${T}`])).insertId;
  ids.dokter = (await query("INSERT INTO nakes (kode, nama, profesi) VALUES (?, 'UJI SHF DOKTER', 'DOKTER')", [`UJISHF${T}`])).insertId;
  ids.bank = (await queryOne("SELECT id FROM rekening_kas WHERE kode = 'BANK-1'")).id;
  await query("DELETE FROM akuntansi_pengaturan WHERE kunci = 'kasir'");
}
const ready = () => (siap ??= setup());

const call = (method, path, body, who = 'admin', headers = {}) =>
  fetch(`${base}${path}`, {
    method,
    headers: { Cookie: cookies[who], 'X-Requested-With': 'simrs', 'Content-Type': 'application/json', ...headers },
    body: body ? JSON.stringify(body) : undefined,
  }).then(async (r) => ({ status: r.status, json: await r.json() }));

const tunggu = async (fn, pesan) => {
  for (let i = 0; i < 80; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(pesan);
};

async function tagihanFinal(nominal) {
  n += 1;
  const pasienId = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, 'P', '1985-01-01')", [`S${T}${n}`, `UJISHF PASIEN ${n}`])).insertId;
  const kid = (await query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status) VALUES (?, ?, 'RJ', ?, ?, 1, 'DILAYANI')",
    [`UJISHF-${T}-${n}`, pasienId, ids.unit, ids.dokter],
  )).insertId;
  const { addItem } = await import('../src/modules/billing/billing.core.js');
  const tid = await transaction((conn) => addItem(conn, { kunjunganId: kid, sumber: 'ADMINISTRASI', deskripsi: 'UJI SHF administrasi', qty: 1, harga: nominal }));
  const f = await call('POST', `/billing/tagihan/${tid}/final`, {}, 'admin');
  assert.equal(f.status, 200, JSON.stringify(f.json));
  return { tid, pasienId, kid };
}

const kodeAkun = async (id) => (await queryOne('SELECT kode FROM akun WHERE id = ?', [id])).kode;
const barisJurnal = async (jurnalId) =>
  (await query('SELECT a.kode, d.debit, d.kredit FROM jurnal_detail d JOIN akun a ON a.id = d.akun_id WHERE d.jurnal_id = ? ORDER BY d.debit DESC', [jurnalId])).map((r) => ({
    kode: r.kode,
    debit: Number(r.debit),
    kredit: Number(r.kredit),
  }));

after(async () => {
  if (dbOk && ids.unit) {
    await query("DELETE FROM akuntansi_pengaturan WHERE kunci = 'kasir'").catch(() => {});
    await query("UPDATE kasir_shift SET status = 'TUTUP' WHERE kasir_id IN (?, ?, ?) AND status = 'BUKA'", [ids.KASIR, ids.KASIR2, ids.KEUANGAN]).catch(() => {});
    await query('UPDATE unit SET aktif = 0 WHERE id = ?', [ids.unit]).catch(() => {});
    await query('UPDATE nakes SET aktif = 0 WHERE id = ?', [ids.dokter]).catch(() => {});
    await query('UPDATE pengguna SET aktif = 0 WHERE id IN (?, ?, ?)', [ids.KASIR, ids.KASIR2, ids.KEUANGAN]).catch(() => {});
  }
  server?.close();
  await pool.end();
});

test('Shift kasir: buka → cap transaksi → kas sistem → tutup dengan selisih (jurnal) → buka kembali → tutup → setor', opts, async () => {
  await ready();
  // Belum ada shift.
  const awal = await call('GET', '/billing/shift/saya', null, 'KASIR');
  assert.equal(awal.status, 200);
  assert.equal(awal.json.data.shift, null);
  assert.equal(awal.json.data.wajib_shift, false);

  // Buka shift dengan modal 200.000; buka dua kali ditolak.
  const b = await call('POST', '/billing/shift/buka', { modal_awal: 200000, loket: 'Loket 1' }, 'KASIR');
  assert.equal(b.status, 201, JSON.stringify(b.json));
  const sid = b.json.data.id;
  assert.match(b.json.data.no_shift, /^SHF/);
  assert.equal((await call('POST', '/billing/shift/buka', { modal_awal: 0 }, 'KASIR')).status, 409);
  assert.equal((await call('POST', '/billing/shift/buka', { modal_awal: -1 }, 'KASIR')).status, 422);

  // Transaksi kasir: tunai 150.000 (uang diterima 200.000), debit 75.000, deposit tunai 300.000.
  const t1 = await tagihanFinal(150000);
  const t2 = await tagihanFinal(75000);
  const t3 = await tagihanFinal(40000);
  const p1 = await call('POST', `/billing/tagihan/${t1.tid}/bayar`, { metode: 'TUNAI', jumlah: 150000, uang_diterima: 200000 }, 'KASIR', { 'Idempotency-Key': `shf-p1-${T}` });
  assert.equal(p1.status, 200, JSON.stringify(p1.json));
  assert.equal(p1.json.data.kembalian, 50000);
  const p2 = await call('POST', `/billing/tagihan/${t2.tid}/bayar`, { metode: 'DEBIT', jumlah: 75000, referensi: 'APR123' }, 'KASIR', { 'Idempotency-Key': `shf-p2-${T}` });
  assert.equal(p2.status, 200);
  const p3 = await call('POST', `/billing/tagihan/${t3.tid}/bayar`, { metode: 'TUNAI', jumlah: 40000 }, 'KASIR', { 'Idempotency-Key': `shf-p3-${T}` });
  assert.equal(p3.status, 200);
  const dp = await call('POST', '/billing/deposit', { pasien_id: t1.pasienId, metode: 'TUNAI', jumlah: 300000 }, 'admin', { 'Idempotency-Key': `shf-dp-admin-${T}` });
  assert.equal(dp.status, 200, JSON.stringify(dp.json));
  // Deposit oleh admin (tanpa shift) TIDAK masuk shift kasir.
  assert.equal((await queryOne('SELECT shift_id FROM deposit_pasien WHERE id = ?', [dp.json.data.id])).shift_id, null);

  for (const p of [p1, p2, p3]) {
    assert.equal(Number((await queryOne('SELECT shift_id FROM pembayaran WHERE id = ?', [p.json.data.pembayaran_id])).shift_id), sid);
  }

  // Pembatalan p3 (tunai 40.000) oleh admin tanpa shift → dicap ke shift asal yang masih BUKA.
  const bt = await call('POST', `/billing/pembayaran/${p3.json.data.pembayaran_id}/batal`, { alasan: 'salah tagihan' }, 'admin');
  assert.equal(bt.status, 200, JSON.stringify(bt.json));
  const rowBatal = await queryOne('SELECT batal_shift_id, dibatalkan_oleh FROM pembayaran WHERE id = ?', [p3.json.data.pembayaran_id]);
  assert.equal(Number(rowBatal.batal_shift_id), sid);
  assert.ok(rowBatal.dibatalkan_oleh);

  // Kas sistem = 200.000 + 150.000 + 40.000 − 40.000 = 350.000; non-tunai DEBIT 75.000.
  const saya = await call('GET', '/billing/shift/saya', null, 'KASIR');
  const r = saya.json.data.shift.ringkasan_live;
  assert.equal(r.tunai.modal, 200000);
  assert.equal(r.tunai.masuk, 190000);
  assert.equal(r.tunai.keluar, 40000);
  assert.equal(r.tunai.sistem, 350000);
  assert.deepEqual(r.per_metode, [{ metode: 'DEBIT', jumlah: 75000, n: 1 }]);
  assert.equal(r.jumlah_batal, 1);

  // Kasir lain tidak boleh melihat / menutup shift ini; keuangan boleh melihat.
  assert.equal((await call('GET', `/billing/shift/${sid}`, null, 'KASIR2')).status, 403);
  assert.equal((await call('POST', `/billing/shift/${sid}/tutup`, { fisik_tunai: 350000 }, 'KASIR2')).status, 403);
  assert.equal((await call('GET', `/billing/shift/${sid}`, null, 'KEUANGAN')).status, 200);

  // Setor sebelum tutup ditolak.
  assert.equal((await call('POST', `/billing/shift/${sid}/setor`, { rekening_tujuan_id: ids.bank, jumlah: 1000 }, 'KASIR')).status, 409);

  // Tutup: pecahan ≠ fisik → 400; selisih tanpa catatan → 400.
  const beda = await call('POST', `/billing/shift/${sid}/tutup`, { fisik_tunai: 349000, pecahan: { 100000: 3, 50000: 1 } }, 'KASIR');
  assert.equal(beda.status, 400);
  assert.match(beda.json.error.message, /tidak sama dengan total rincian pecahan/);
  const tanpaCatatan = await call('POST', `/billing/shift/${sid}/tutup`, { pecahan: { 100000: 3, 20000: 2, 5000: 1, 2000: 2 } }, 'KASIR');
  assert.equal(tanpaCatatan.status, 400);
  assert.match(tanpaCatatan.json.error.message, /catatan/);

  // Fisik 349.000 (kurang 1.000) → jurnal Dr 5-3106 / Cr KAS.TUNAI 1.000.
  const tutup = await call('POST', `/billing/shift/${sid}/tutup`, { pecahan: { 100000: 3, 20000: 2, 5000: 1, 2000: 2 }, catatan: 'uang receh kurang' }, 'KASIR');
  assert.equal(tutup.status, 200, JSON.stringify(tutup.json));
  const s1 = tutup.json.data;
  assert.equal(s1.status, 'TUTUP');
  assert.equal(s1.sistem_tunai, 350000);
  assert.equal(s1.fisik_tunai, 349000);
  assert.equal(s1.selisih, -1000);
  assert.deepEqual(s1.pecahan, { 100000: 3, 20000: 2, 5000: 1, 2000: 2 });
  assert.equal(s1.ringkasan.tunai.sistem, 350000);
  const kasTunai = await kodeAkun((await queryOne("SELECT akun_id FROM akun_pemetaan WHERE kunci = 'KAS.TUNAI' AND unit_id = 0")).akun_id);
  assert.deepEqual(await barisJurnal(s1.jurnal_selisih_id), [
    { kode: '5-3106', debit: 1000, kredit: 0 },
    { kode: kasTunai, debit: 0, kredit: 1000 },
  ]);
  // Transaksi setelah tutup tidak lagi masuk shift (kasir tanpa shift; wajib_shift mati).
  const t4 = await tagihanFinal(10000);
  const p4 = await call('POST', `/billing/tagihan/${t4.tid}/bayar`, { metode: 'TUNAI', jumlah: 10000 }, 'KASIR', { 'Idempotency-Key': `shf-p4-${T}` });
  assert.equal(p4.status, 200);
  assert.equal((await queryOne('SELECT shift_id FROM pembayaran WHERE id = ?', [p4.json.data.pembayaran_id])).shift_id, null);

  // Kasir tidak boleh membuka kembali; keuangan boleh → jurnal selisih dibalik.
  assert.equal((await call('POST', `/billing/shift/${sid}/buka-kembali`, { alasan: 'salah hitung' }, 'KASIR')).status, 403);
  const bk = await call('POST', `/billing/shift/${sid}/buka-kembali`, { alasan: 'salah hitung, uang terselip' }, 'KEUANGAN');
  assert.equal(bk.status, 200, JSON.stringify(bk.json));
  assert.equal(bk.json.data.status, 'BUKA');
  assert.equal((await queryOne('SELECT status FROM jurnal WHERE id = ?', [s1.jurnal_selisih_id])).status, 'DIBATALKAN');
  assert.ok(await queryOne("SELECT id FROM jurnal WHERE sumber = 'PEMBALIK' AND ref_id = ? AND status = 'POSTED'", [s1.jurnal_selisih_id]));

  // Tutup ulang pas (350.000) → tanpa jurnal selisih.
  const tutup2 = await call('POST', `/billing/shift/${sid}/tutup`, { fisik_tunai: 350000 }, 'KASIR');
  assert.equal(tutup2.status, 200, JSON.stringify(tutup2.json));
  assert.equal(tutup2.json.data.selisih, 0);
  assert.equal(tutup2.json.data.jurnal_selisih_id, null);
  assert.equal((await call('POST', `/billing/shift/${sid}/tutup`, { fisik_tunai: 350000 }, 'KASIR')).status, 409);

  // Setor: melebihi fisik → 400; 150.000 (fisik − modal) → TRANSFER kas kasir → bank.
  assert.equal((await call('POST', `/billing/shift/${sid}/setor`, { rekening_tujuan_id: ids.bank, jumlah: 350001 }, 'KASIR')).status, 400);
  const st = await call('POST', `/billing/shift/${sid}/setor`, { rekening_tujuan_id: ids.bank, jumlah: 150000, referensi: 'SLIP-001' }, 'KASIR');
  assert.equal(st.status, 200, JSON.stringify(st.json));
  assert.equal(st.json.data.status, 'DISETOR');
  assert.equal(st.json.data.setoran_jumlah, 150000);
  const tk = await queryOne('SELECT * FROM transaksi_kas WHERE id = ?', [st.json.data.setoran_kas_id]);
  assert.equal(tk.jenis, 'TRANSFER');
  assert.equal(Number(tk.shift_id), sid);
  assert.equal(tk.referensi, 'SLIP-001');
  assert.deepEqual(await barisJurnal(tk.jurnal_id), [
    { kode: '1-1110', debit: 150000, kredit: 0 },
    { kode: kasTunai, debit: 0, kredit: 150000 },
  ]);
  assert.equal((await call('POST', `/billing/shift/${sid}/setor`, { rekening_tujuan_id: ids.bank, jumlah: 1000 }, 'KASIR')).status, 409);
  assert.equal((await call('POST', `/billing/shift/${sid}/buka-kembali`, { alasan: 'coba lagi' }, 'KEUANGAN')).status, 409);

  // Bukti kas setoran (cetak TRF) dapat dibaca keuangan.
  const bukti = await call('GET', `/akuntansi/kas/${tk.id}`, null, 'KEUANGAN');
  assert.equal(bukti.status, 200, JSON.stringify(bukti.json));
  assert.equal(bukti.json.data.no_shift, s1.no_shift);
  assert.equal(bukti.json.data.baris.length, 2);

  // Detail shift: daftar transaksi memuat kuitansi, pembatalan & laporan.
  const det = await call('GET', `/billing/shift/${sid}`, null, 'KASIR');
  const jenis = det.json.data.transaksi.map((x) => x.jenis);
  assert.deepEqual(jenis.filter((j) => j === 'BAYAR').length, 3);
  assert.ok(det.json.data.transaksi.find((x) => x.nomor === p3.json.data.no_kwitansi && x.batal_di_shift_ini));

  // Daftar: kasir hanya miliknya; keuangan bisa filter kasir.
  const l1 = await call('GET', '/billing/shift', null, 'KASIR2');
  assert.ok(!l1.json.data.items.some((x) => x.id === sid));
  const l2 = await call('GET', `/billing/shift?kasir_id=${ids.KASIR}`, null, 'KEUANGAN');
  assert.ok(l2.json.data.items.some((x) => x.id === sid));
});

test('Wajib shift: tunai ditolak tanpa shift, non-tunai tetap boleh; pembatalan & deposit dicap shift pembatal', opts, async () => {
  await ready();
  const set = await call('PUT', '/akuntansi/pengaturan/kasir', { wajib_shift: true }, 'admin');
  assert.equal(set.status, 200, JSON.stringify(set.json));
  try {
    const t = await tagihanFinal(20000);
    const tolak = await call('POST', `/billing/tagihan/${t.tid}/bayar`, { metode: 'TUNAI', jumlah: 20000 }, 'KASIR2', { 'Idempotency-Key': `shf-w1-${T}` });
    assert.equal(tolak.status, 409);
    assert.match(tolak.json.error.message, /Buka shift kasir/);
    assert.equal((await call('GET', '/billing/shift/saya', null, 'KASIR2')).json.data.wajib_shift, true);
    // Non-tunai boleh tanpa shift.
    const qris = await call('POST', `/billing/tagihan/${t.tid}/bayar`, { metode: 'QRIS', jumlah: 5000, referensi: 'QR1' }, 'KASIR2', { 'Idempotency-Key': `shf-w2-${T}` });
    assert.equal(qris.status, 200, JSON.stringify(qris.json));
    // Buka shift → tunai diterima & dicap.
    const b = await call('POST', '/billing/shift/buka', { modal_awal: 0 }, 'KASIR2');
    assert.equal(b.status, 201);
    const ok1 = await call('POST', `/billing/tagihan/${t.tid}/bayar`, { metode: 'TUNAI', jumlah: 15000 }, 'KASIR2', { 'Idempotency-Key': `shf-w3-${T}` });
    assert.equal(ok1.status, 200, JSON.stringify(ok1.json));
    assert.equal(Number((await queryOne('SELECT shift_id FROM pembayaran WHERE id = ?', [ok1.json.data.pembayaran_id])).shift_id), b.json.data.id);
    // Tutup shift → pembatalan tunai oleh admin (tanpa shift, shift asal sudah TUTUP) ditolak karena wajib shift.
    const tutup = await call('POST', `/billing/shift/${b.json.data.id}/tutup`, { fisik_tunai: 15000 }, 'KASIR2');
    assert.equal(tutup.status, 200, JSON.stringify(tutup.json));
    const batal = await call('POST', `/billing/pembayaran/${ok1.json.data.pembayaran_id}/batal`, { alasan: 'uji wajib shift' }, 'admin');
    assert.equal(batal.status, 409);
    // Shift yang ditutup tidak berubah oleh pembatalan setelahnya (snapshot = hitung ulang).
    const det = await call('GET', `/billing/shift/${b.json.data.id}`, null, 'KEUANGAN');
    assert.equal(det.json.data.ringkasan_live.tunai.sistem, det.json.data.sistem_tunai);
  } finally {
    await call('PUT', '/akuntansi/pengaturan/kasir', { wajib_shift: false }, 'admin');
  }
});
