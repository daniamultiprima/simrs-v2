/**
 * P2-3 (migrasi 827): pembayaran utang kolektif, pembatalan pembayaran per voucher, uang muka pemasok, giro/cek.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test --test-concurrency=1 tests/hutang-lanjut.test.js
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
const besok = new Date(Date.now() - new Date().getTimezoneOffset() * 60000 + 86400000).toISOString().slice(0, 10);
const P = `PT UJI HTL ${T}`;
const Q = `CV LAIN HTL ${T}`;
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
  const pr = await queryOne("SELECT id FROM peran WHERE kode = 'KEUANGAN'");
  const uname = `ujihtl${T}keu`;
  ids.keu = (await query('INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, ?, ?)', [uname, `UJI HTL KEU ${T}`, await bcrypt.hash('UjiHtl123!', 4), pr.id])).insertId;
  cookies.keu = await tokenUntuk(uname);
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
  ids.bank = (await queryOne("SELECT id FROM rekening_kas WHERE kode = 'BANK-1'")).id;
  ids.kas = (await queryOne("SELECT id FROM rekening_kas WHERE kode = 'KAS-KECIL'")).id;
  ids.beban = (await queryOne("SELECT id FROM akun WHERE kode = '5-2101'")).id;
  ids.penjamin = (await query("INSERT INTO penjamin (kode, nama, jenis) VALUES (?, ?, 'ASURANSI')", [`UJIHTL${T}`, `PT ASURANSI HTL ${T}`])).insertId;
  ids.akunPiutang = (await queryOne("SELECT id FROM akun WHERE kode = '1-1220'")).id;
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

async function utang(pemasok, nominal) {
  n += 1;
  const r = await call('admin', 'POST', '/akuntansi/hutang', { pemasok, no_faktur: `F-${T}-${n}`, tanggal: hariIni, jatuh_tempo: hariIni, nominal, akun_debit_id: ids.beban });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.json.data.id;
}
const kartu = (id) => queryOne('SELECT nominal, terbayar, sisa, status FROM hutang WHERE id = ?', [id]);
const jurnal = (id) => queryOne('SELECT id, sumber, status, total FROM jurnal WHERE id = ?', [id]);
const baris = (jid) => query('SELECT a.kode, d.debit, d.kredit FROM jurnal_detail d JOIN akun a ON a.id = d.akun_id WHERE d.jurnal_id = ? ORDER BY d.id', [jid]);
async function piutangPenjamin(nominal) {
  n += 1;
  const tid = (await query("INSERT INTO tagihan (no_tagihan, penjamin_id, status, total, ditanggung) VALUES (?, ?, 'FINAL', ?, ?)", [`UJIHTL-${T}-${n}`, ids.penjamin, nominal, nominal])).insertId;
  return (await query("INSERT INTO piutang (tagihan_id, porsi, penjamin_id, akun_id, tanggal, nominal) VALUES (?, 'PENJAMIN', ?, ?, ?, ?)", [tid, ids.penjamin, ids.akunPiutang, hariIni, nominal])).insertId;
}

after(async () => {
  if (dbOk && siap) {
    await query('UPDATE pengguna SET aktif = 0 WHERE id = ?', [ids.keu]).catch(() => {});
    if (setelanAwal) await query("REPLACE INTO akuntansi_pengaturan (kunci, nilai) VALUES ('persetujuan', ?)", [JSON.stringify(setelanAwal.nilai)]).catch(() => {});
    else await query("DELETE FROM akuntansi_pengaturan WHERE kunci = 'persetujuan'").catch(() => {});
  }
  server?.close();
  await pool.end();
});

test('Bayar kolektif: satu jurnal untuk banyak utang satu pemasok; validasi pemasok & sisa', opts, async () => {
  await ready();
  ids.h1 = await utang(P, 1_000_000);
  ids.h2 = await utang(P, 2_000_000);
  ids.h3 = await utang(P, 500_000);
  ids.hq = await utang(Q, 700_000);

  const campur = await call('keu', 'POST', '/akuntansi/hutang/bayar-kolektif', { tanggal: hariIni, rekening_id: ids.bank, alokasi: [{ hutang_id: ids.h1, jumlah: 100 }, { hutang_id: ids.hq, jumlah: 100 }] });
  assert.equal(campur.status, 409);
  assert.match(campur.json.error.message, /pemasok lain/);
  const lebih = await call('keu', 'POST', '/akuntansi/hutang/bayar-kolektif', { tanggal: hariIni, rekening_id: ids.bank, alokasi: [{ hutang_id: ids.h1, jumlah: 1_000_001 }] });
  assert.equal(lebih.status, 409);
  const dobel = await call('keu', 'POST', '/akuntansi/hutang/bayar-kolektif', { tanggal: hariIni, rekening_id: ids.bank, alokasi: [{ hutang_id: ids.h1, jumlah: 1 }, { hutang_id: ids.h1, jumlah: 1 }] });
  assert.equal(dobel.status, 400);

  const r = await call('keu', 'POST', '/akuntansi/hutang/bayar-kolektif', { tanggal: hariIni, rekening_id: ids.bank, referensi: `TRF-${T}`, alokasi: [{ hutang_id: ids.h1, jumlah: 1_000_000 }, { hutang_id: ids.h2, jumlah: 500_000 }] });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.match(r.json.data.no_bukti, /^BHK-/);
  assert.equal(r.json.data.total, 1_500_000);
  assert.deepEqual(await kartu(ids.h1), { nominal: 1000000, terbayar: 1000000, sisa: 0, status: 'LUNAS' });
  assert.equal((await kartu(ids.h2)).sisa, 1500000);
  const j = await jurnal(r.json.data.jurnal.id);
  assert.equal(j.sumber, 'BAYAR_HUTANG');
  assert.equal(Number(j.total), 1_500_000);
  const b = await baris(j.id);
  assert.equal(b.filter((x) => Number(x.kredit) > 0).length, 1, 'satu baris kredit bank');
  ids.bayarKolektif = r.json.data.pembayaran_id;

  // Bukti pembayaran menampilkan seluruh rincian voucher.
  const cetak = await call('keu', 'GET', `/akuntansi/hutang/pembayaran/${ids.bayarKolektif}`);
  assert.equal(cetak.status, 200);
  assert.equal(cetak.json.data.rincian.length, 2);
  assert.equal(cetak.json.data.total_voucher, 1_500_000);
  assert.equal(cetak.json.data.no_kolektif, r.json.data.no_bukti);

  // Membalik jurnal pembayaran dari menu Jurnal tetap ditolak (buku pembantu).
  const lewatJurnal = await call('admin', 'POST', `/akuntansi/jurnal/${j.id}/batal`, { alasan: 'uji' });
  assert.equal(lewatJurnal.status, 409);
});

test('Batal pembayaran: utuh per voucher, kartu utang pulih, izin akuntansi.setujui', opts, async () => {
  await ready();
  const tolak = await call('keu', 'POST', `/akuntansi/hutang/pembayaran/${ids.bayarKolektif}/batal`, { alasan: 'salah transfer' });
  assert.equal(tolak.status, 403);
  const r = await call('admin', 'POST', `/akuntansi/hutang/pembayaran/${ids.bayarKolektif}/batal`, { alasan: 'salah transfer' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.jumlah_baris, 2);
  assert.equal(r.json.data.total, 1_500_000);
  assert.deepEqual(await kartu(ids.h1), { nominal: 1000000, terbayar: 0, sisa: 1000000, status: 'TERBUKA' });
  assert.equal((await kartu(ids.h2)).sisa, 2000000);
  const hp = await query('SELECT batal, batal_tanggal, jurnal_id FROM hutang_pembayaran WHERE kolektif_id = (SELECT kolektif_id FROM hutang_pembayaran WHERE id = ?)', [ids.bayarKolektif]);
  assert.ok(hp.every((x) => x.batal === 1 && x.batal_tanggal));
  assert.equal((await jurnal(hp[0].jurnal_id)).status, 'DIBATALKAN');
  assert.equal((await queryOne('SELECT k.status FROM hutang_bayar_kolektif k JOIN hutang_pembayaran hp ON hp.kolektif_id = k.id WHERE hp.id = ?', [ids.bayarKolektif])).status, 'BATAL');
  assert.equal((await call('admin', 'POST', `/akuntansi/hutang/pembayaran/${ids.bayarKolektif}/batal`, { alasan: 'lagi' })).status, 409);
  // Umur utang per hari ini: pembayaran batal tidak mengurangi sisa.
  const umur = await call('keu', 'GET', `/akuntansi/hutang/umur?per=${hariIni}`);
  assert.equal(umur.json.data.rows.find((x) => x.pemasok === P).total, 3_500_000);
  // Riwayat di kartu utang menandai batal.
  const det = await call('keu', 'GET', `/akuntansi/hutang/${ids.h1}`);
  assert.equal(det.json.data.pembayaran[0].batal, 1);
});

test('Uang muka pemasok: bayar, pakai, kembali, pembatalan berurutan', opts, async () => {
  await ready();
  const um = await call('keu', 'POST', '/akuntansi/uang-muka-pemasok', { tanggal: hariIni, pemasok: `  ${P} `, rekening_id: ids.bank, nominal: 800_000, referensi: `DP-${T}` });
  assert.equal(um.status, 201, JSON.stringify(um.json));
  ids.um = um.json.data.id;
  const b = await baris(um.json.data.jurnal.id);
  assert.deepEqual(b.map((x) => [x.kode, Number(x.debit), Number(x.kredit)]), [['1-1401', 800_000, 0], ['1-1110', 0, 800_000]]);

  const lain = await call('keu', 'POST', `/akuntansi/uang-muka-pemasok/${ids.um}/pakai`, { tanggal: hariIni, alokasi: [{ hutang_id: ids.hq, jumlah: 100_000 }] });
  assert.equal(lain.status, 409, 'utang pemasok lain ditolak');
  const lebih = await call('keu', 'POST', `/akuntansi/uang-muka-pemasok/${ids.um}/pakai`, { tanggal: hariIni, alokasi: [{ hutang_id: ids.h2, jumlah: 900_000 }] });
  assert.equal(lebih.status, 409, 'melebihi sisa uang muka');

  const pakai = await call('keu', 'POST', `/akuntansi/uang-muka-pemasok/${ids.um}/pakai`, { tanggal: hariIni, alokasi: [{ hutang_id: ids.h3, jumlah: 500_000 }, { hutang_id: ids.h1, jumlah: 300_000 }] });
  assert.equal(pakai.status, 200, JSON.stringify(pakai.json));
  assert.equal(pakai.json.data.sisa, 0);
  assert.equal((await kartu(ids.h3)).status, 'LUNAS');
  assert.equal((await kartu(ids.h1)).sisa, 700000);
  const bp = await baris(pakai.json.data.jurnal.id);
  assert.deepEqual(bp.filter((x) => Number(x.kredit) > 0).map((x) => [x.kode, Number(x.kredit)]), [['1-1401', 800_000]]);
  let row = await queryOne('SELECT status, sisa FROM uang_muka_pemasok WHERE id = ?', [ids.um]);
  assert.deepEqual(row, { status: 'HABIS', sisa: 0 });
  assert.equal((await call('keu', 'POST', `/akuntansi/uang-muka-pemasok/${ids.um}/kembali`, { tanggal: hariIni, rekening_id: ids.bank, jumlah: 1 })).status, 409);
  assert.equal((await call('admin', 'POST', `/akuntansi/uang-muka-pemasok/${ids.um}/batal`, { alasan: 'uji batal' })).status, 409);

  // Batalkan pemakaian → utang & uang muka pulih.
  const det = await call('keu', 'GET', `/akuntansi/uang-muka-pemasok/${ids.um}`);
  const mPakai = det.json.data.mutasi.find((m) => m.jenis === 'PAKAI');
  assert.ok(mPakai.utang.includes('HT-'));
  const bm = await call('admin', 'POST', `/akuntansi/uang-muka-pemasok/mutasi/${mPakai.id}/batal`, { alasan: 'salah alokasi' });
  assert.equal(bm.status, 200, JSON.stringify(bm.json));
  row = await queryOne('SELECT status, sisa, terpakai FROM uang_muka_pemasok WHERE id = ?', [ids.um]);
  assert.deepEqual(row, { status: 'TERBUKA', sisa: 800000, terpakai: 0 });
  assert.equal((await kartu(ids.h3)).status, 'TERBUKA');
  assert.equal((await queryOne('SELECT batal FROM uang_muka_pemasok_mutasi WHERE id = ?', [mPakai.id])).batal, 1);

  // Pengembalian sebagian ke kas, lalu dibatalkan.
  const kb = await call('keu', 'POST', `/akuntansi/uang-muka-pemasok/${ids.um}/kembali`, { tanggal: hariIni, rekening_id: ids.kas, jumlah: 200_000 });
  assert.equal(kb.status, 200, JSON.stringify(kb.json));
  assert.equal(kb.json.data.sisa, 600_000);
  const bk = await call('admin', 'POST', `/akuntansi/uang-muka-pemasok/mutasi/${kb.json.data.mutasi_id}/batal`, { alasan: 'salah catat' });
  assert.equal(bk.status, 200);
  assert.equal((await queryOne('SELECT sisa FROM uang_muka_pemasok WHERE id = ?', [ids.um])).sisa, 800000);

  // Belum terpakai → boleh dibatalkan; jurnal dibalik.
  const bt = await call('admin', 'POST', `/akuntansi/uang-muka-pemasok/${ids.um}/batal`, { alasan: 'DP dibatalkan pemasok' });
  assert.equal(bt.status, 200, JSON.stringify(bt.json));
  assert.equal((await jurnal(um.json.data.jurnal.id)).status, 'DIBATALKAN');
  // Jurnal uang muka tidak boleh dibalik dari menu Jurnal.
  const um2 = await call('keu', 'POST', '/akuntansi/uang-muka-pemasok', { tanggal: hariIni, pemasok: P, rekening_id: ids.bank, nominal: 10_000 });
  assert.equal((await call('admin', 'POST', `/akuntansi/jurnal/${um2.json.data.jurnal.id}/batal`, { alasan: 'uji' })).status, 409);
  await call('admin', 'POST', `/akuntansi/uang-muka-pemasok/${um2.json.data.id}/batal`, { alasan: 'bersih-bersih' });
});

test('Giro keluar: cadangan mencegah bayar ganda, cair = pembayaran kolektif, batal setelah cair', opts, async () => {
  await ready();
  const dasar = { arah: 'KELUAR', jenis: 'GIRO', bank: 'BANK UJI', tanggal: hariIni, rekening_id: ids.bank };
  const kas = await call('keu', 'POST', '/akuntansi/giro', { ...dasar, no_warkat: `GK-${T}-0`, jatuh_tempo: besok, nominal: 1_000_000, rekening_id: ids.kas, alokasi: [{ ref_id: ids.h2, jumlah: 1_000_000 }] });
  assert.equal(kas.status, 400, 'rekening kas ditolak');
  const tidakSama = await call('keu', 'POST', '/akuntansi/giro', { ...dasar, no_warkat: `GK-${T}-0`, jatuh_tempo: besok, nominal: 900_000, alokasi: [{ ref_id: ids.h2, jumlah: 1_000_000 }] });
  assert.equal(tidakSama.status, 400, 'total alokasi ≠ nominal');

  const g = await call('keu', 'POST', '/akuntansi/giro', { ...dasar, no_warkat: `GK-${T}-1`, jatuh_tempo: besok, nominal: 1_000_000, alokasi: [{ ref_id: ids.h2, jumlah: 1_000_000 }] });
  assert.equal(g.status, 201, JSON.stringify(g.json));
  ids.giro1 = g.json.data.id;
  assert.equal(g.json.data.pihak, P);
  const dupe = await call('keu', 'POST', '/akuntansi/giro', { ...dasar, no_warkat: `GK-${T}-1`, jatuh_tempo: besok, nominal: 100, alokasi: [{ ref_id: ids.h2, jumlah: 100 }] });
  assert.equal(dupe.status, 409, 'nomor warkat ganda');

  // Sisa utang 2.000.000, 1.000.000 dalam giro → bayar biasa maksimal 1.000.000.
  const det = await call('keu', 'GET', `/akuntansi/hutang/${ids.h2}`);
  assert.equal(det.json.data.dalam_giro, 1_000_000);
  const list = await call('keu', 'GET', `/akuntansi/hutang?pemasok=${encodeURIComponent(P)}`);
  assert.equal(Number(list.json.data.find((x) => x.id === ids.h2).dalam_giro), 1_000_000);
  assert.equal((await call('keu', 'POST', `/akuntansi/hutang/${ids.h2}/bayar`, { tanggal: hariIni, jumlah: 1_000_001, rekening_id: ids.bank })).status, 409);
  assert.equal((await call('keu', 'POST', '/akuntansi/hutang/bayar-kolektif', { tanggal: hariIni, rekening_id: ids.bank, alokasi: [{ hutang_id: ids.h2, jumlah: 1_500_000 }] })).status, 409);
  assert.equal((await call('keu', 'POST', '/akuntansi/giro', { ...dasar, no_warkat: `GK-${T}-2`, jatuh_tempo: besok, nominal: 1_500_000, alokasi: [{ ref_id: ids.h2, jumlah: 1_500_000 }] })).status, 409);

  // Belum efektif → tidak bisa cair.
  assert.equal((await call('keu', 'POST', `/akuntansi/giro/${ids.giro1}/cair`, { tanggal: hariIni })).status, 400);
  const cair = await call('keu', 'POST', `/akuntansi/giro/${ids.giro1}/cair`, { tanggal: besok });
  assert.equal(cair.status, 200, JSON.stringify(cair.json));
  assert.equal((await kartu(ids.h2)).sisa, 1000000);
  const gr = await queryOne('SELECT status, jurnal_id, tanggal_cair FROM giro WHERE id = ?', [ids.giro1]);
  assert.equal(gr.status, 'CAIR');
  assert.equal((await jurnal(gr.jurnal_id)).sumber, 'BAYAR_HUTANG');
  assert.equal((await call('keu', 'POST', `/akuntansi/giro/${ids.giro1}/tolak`, { alasan: 'kosong' })).status, 409);
  assert.equal((await call('keu', 'GET', `/akuntansi/hutang/${ids.h2}`)).json.data.dalam_giro, 0);

  // Warkat ternyata ditolak setelah dibukukan → batalkan pembayarannya; giro ikut BATAL.
  const gd = await call('keu', 'GET', `/akuntansi/giro/${ids.giro1}`);
  assert.ok(gd.json.data.pembayaran_id);
  const bt = await call('admin', 'POST', `/akuntansi/hutang/pembayaran/${gd.json.data.pembayaran_id}/batal`, { alasan: 'giro ditolak kliring' });
  assert.equal(bt.status, 200, JSON.stringify(bt.json));
  assert.equal((await queryOne('SELECT status FROM giro WHERE id = ?', [ids.giro1])).status, 'BATAL');
  assert.equal((await kartu(ids.h2)).sisa, 2000000);

  // Ditolak sebelum cair → cadangan dilepas tanpa jurnal.
  const g2 = await call('keu', 'POST', '/akuntansi/giro', { ...dasar, jenis: 'CEK', no_warkat: `GK-${T}-3`, jatuh_tempo: hariIni, nominal: 500_000, alokasi: [{ ref_id: ids.h2, jumlah: 500_000 }] });
  assert.equal(g2.status, 201);
  const tl = await call('keu', 'POST', `/akuntansi/giro/${g2.json.data.id}/tolak`, { alasan: 'dana tidak cukup' });
  assert.equal(tl.status, 200);
  assert.equal((await queryOne('SELECT status, jurnal_id FROM giro WHERE id = ?', [g2.json.data.id])).jurnal_id, null);
  assert.equal((await call('keu', 'GET', `/akuntansi/hutang/${ids.h2}`)).json.data.dalam_giro, 0);
});

test('Giro masuk: cadangan piutang, cair = penerimaan piutang, batal jurnal → giro BATAL', opts, async () => {
  await ready();
  const pid = await piutangPenjamin(3_000_000);
  const g = await call('keu', 'POST', '/akuntansi/giro', { arah: 'MASUK', jenis: 'GIRO', no_warkat: `GM-${T}-1`, bank: 'BANK PENJAMIN', tanggal: hariIni, jatuh_tempo: hariIni, nominal: 2_000_000, pihak: 'PT ASURANSI', rekening_id: ids.bank, alokasi: [{ ref_id: pid, jumlah: 2_000_000 }] });
  assert.equal(g.status, 201, JSON.stringify(g.json));
  // Penerimaan lain atas piutang yang sama maksimal 1.000.000.
  const lebih = await call('keu', 'POST', '/akuntansi/piutang/penerimaan', { tanggal: hariIni, rekening_id: ids.bank, alokasi: [{ piutang_id: pid, jumlah: 1_500_000 }] });
  assert.equal(lebih.status, 409);
  assert.match(lebih.json.error.message, /giro/);
  const cair = await call('keu', 'POST', `/akuntansi/giro/${g.json.data.id}/cair`, { tanggal: hariIni });
  assert.equal(cair.status, 200, JSON.stringify(cair.json));
  assert.equal((await queryOne('SELECT sisa FROM piutang WHERE id = ?', [pid])).sisa, 1000000);
  const jid = (await queryOne('SELECT jurnal_id FROM giro WHERE id = ?', [g.json.data.id])).jurnal_id;
  assert.equal((await jurnal(jid)).sumber, 'PENERIMAAN_PIUTANG');
  const bj = await call('admin', 'POST', `/akuntansi/jurnal/${jid}/batal`, { alasan: 'giro ditolak setelah kliring' });
  assert.equal(bj.status, 200, JSON.stringify(bj.json));
  assert.equal((await queryOne('SELECT status FROM giro WHERE id = ?', [g.json.data.id])).status, 'BATAL');
  assert.equal((await queryOne('SELECT sisa FROM piutang WHERE id = ?', [pid])).sisa, 3000000);
});

test('Persetujuan nilai: bayar kolektif, uang muka & giro keluar diajukan lalu dijalankan saat disetujui', opts, async () => {
  await ready();
  assert.equal((await call('admin', 'PUT', '/akuntansi/pengaturan/persetujuan', { kas_keluar: 0, bayar_hutang: 100_000, po_logistik: 0, diskon_kasir: 0 })).status, 200);
  try {
    const kol = await call('keu', 'POST', '/akuntansi/hutang/bayar-kolektif', { tanggal: hariIni, rekening_id: ids.bank, alokasi: [{ hutang_id: ids.h1, jumlah: 200_000 }, { hutang_id: ids.h2, jumlah: 300_000 }] });
    assert.equal(kol.status, 202, JSON.stringify(kol.json));
    assert.equal((await kartu(ids.h1)).sisa, 1000000, 'belum dijalankan');
    const st = await call('admin', 'POST', `/persetujuan/${kol.json.data.pengajuan_id}/setujui`, {});
    assert.equal(st.status, 200, JSON.stringify(st.json));
    assert.match(st.json.data.hasil.no_bukti, /^BHK-/);
    assert.equal((await kartu(ids.h1)).sisa, 800000);
    // Dibuat atas nama pengaju.
    assert.equal((await queryOne('SELECT created_by FROM hutang_bayar_kolektif WHERE no_bukti = ?', [st.json.data.hasil.no_bukti])).created_by, ids.keu);

    const um = await call('keu', 'POST', '/akuntansi/uang-muka-pemasok', { tanggal: hariIni, pemasok: P, rekening_id: ids.bank, nominal: 150_000 });
    assert.equal(um.status, 202);
    const su = await call('admin', 'POST', `/persetujuan/${um.json.data.pengajuan_id}/setujui`, {});
    assert.equal(su.status, 200, JSON.stringify(su.json));
    assert.match(su.json.data.hasil.no_uang_muka, /^UMP-/);
    await call('admin', 'POST', `/akuntansi/uang-muka-pemasok/${su.json.data.hasil.uang_muka_id}/batal`, { alasan: 'bersih-bersih' });

    const gk = await call('keu', 'POST', '/akuntansi/giro', { arah: 'KELUAR', jenis: 'GIRO', no_warkat: `GK-${T}-9`, bank: 'BANK UJI', tanggal: hariIni, jatuh_tempo: hariIni, nominal: 400_000, rekening_id: ids.bank, alokasi: [{ ref_id: ids.h2, jumlah: 400_000 }] });
    assert.equal(gk.status, 202);
    assert.equal((await queryOne('SELECT COUNT(*) AS n FROM giro WHERE no_warkat = ?', [`GK-${T}-9`])).n, 0);
    const sg = await call('admin', 'POST', `/persetujuan/${gk.json.data.pengajuan_id}/setujui`, {});
    assert.equal(sg.status, 200, JSON.stringify(sg.json));
    assert.match(sg.json.data.hasil.no_registrasi, /^GR-/);
    // Cair tidak meminta persetujuan lagi.
    const cair = await call('keu', 'POST', `/akuntansi/giro/${sg.json.data.hasil.giro_id}/cair`, { tanggal: hariIni });
    assert.equal(cair.status, 200, JSON.stringify(cair.json));
  } finally {
    await query("DELETE FROM akuntansi_pengaturan WHERE kunci = 'persetujuan'");
  }
});
