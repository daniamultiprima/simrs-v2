/**
 * Penerimaan klaim BPJS (P2-5, migrasi 829): cicilan, pelunasan akhir + selisih, uang muka klaim (UMK) FIFO,
 * denda keterlambatan per BA, pembatalan (urutan & pemulihan), pengaman jalur lama /klaim/bayar, dan
 * perbaikan kartu piutang pada pelunasan klaim lama (umur piutang).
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
let cookie;
const T = Date.now().toString().slice(-6);
const ids = {};
let siap = null;
let n = 0;
const HARI = formatDate();

async function setup() {
  const { createApp } = await import('../src/app.js');
  const { env } = await import('../src/config/env.js');
  assert.notEqual(env.DB_PORT, 3306, 'JANGAN jalankan uji ini terhadap database kerja (3306)');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
  for (let i = 0; i < 50 && !(await queryOne("SELECT id FROM rekening_kas WHERE kode = 'BANK-1'")); i++) await new Promise((r) => setTimeout(r, 100));
  ids.bpjs = (await queryOne("SELECT id FROM penjamin WHERE jenis = 'BPJS' ORDER BY id LIMIT 1")).id;
  ids.unit = (await query("INSERT INTO unit (kode, nama, jenis, prefix_antrean) VALUES (?, 'Poli Uji PKB', 'POLI', 'Q')", [`PKB${T}`])).insertId;
  ids.dokter = (await query("INSERT INTO nakes (kode, nama, profesi) VALUES (?, 'PKB DOKTER', 'DOKTER')", [`PKB${T}`])).insertId;
  ids.bank = await queryOne("SELECT id, akun_id FROM rekening_kas WHERE kode = 'BANK-1'");
  ids.akun = Object.fromEntries((await query("SELECT kode, id FROM akun WHERE kode IN ('2-1603','4-2105','4-1902')")).map((r) => [r.kode, r.id]));
}
const ready = () => (siap ??= setup());

const call = (method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    json: await r.json(),
  }));

const tunggu = async (fn, pesan) => {
  for (let i = 0; i < 80; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(pesan);
};
const jeda = (ms) => new Promise((r) => setTimeout(r, ms));

/** Kunjungan BPJS selesai + tagihan final (tarif RS) + klaim LAYAK (disetujui). */
async function klaimLayak(tarifRs, disetujui) {
  n += 1;
  const pasienId = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, 'L', '1980-01-01')", [`P${T}${n}`, `PKB PASIEN ${n}`])).insertId;
  const sep = `PKB${T}SEP${n}`;
  const kid = (await query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status, waktu_selesai, no_sep) VALUES (?, ?, 'RJ', ?, ?, ?, 'SELESAI', NOW(), ?)",
    [`PKB-${T}-${n}`, pasienId, ids.unit, ids.dokter, ids.bpjs, sep],
  )).insertId;
  const { addItem } = await import('../src/modules/billing/billing.core.js');
  const tid = await transaction((conn) => addItem(conn, { kunjunganId: kid, sumber: 'ADMINISTRASI', deskripsi: 'PKB layanan', qty: 1, harga: tarifRs }));
  const f = await call('POST', `/billing/tagihan/${tid}/final`);
  assert.equal(f.status, 200, JSON.stringify(f.json));
  const piutang = await tunggu(() => queryOne("SELECT * FROM piutang WHERE tagihan_id = ? AND porsi = 'PENJAMIN'", [tid]), 'piutang BPJS tidak terbentuk');
  assert.equal(Number(piutang.nominal), tarifRs, 'piutang BPJS = tarif RS');
  const klaimId = (await query(
    "INSERT INTO klaim (kunjungan_id, no_sep, status, tarif_rs, tarif_klaim, nominal_disetujui, tgl_verifikasi, kode_grup) VALUES (?, ?, 'LAYAK', ?, ?, ?, ?, 'Q-5-44-0')",
    [kid, sep, tarifRs, disetujui, disetujui, HARI],
  )).insertId;
  return { kid, tid, klaimId, piutangId: piutang.id, sep };
}

async function barisJurnal(jurnalId) {
  return query('SELECT akun_id, debit, kredit FROM jurnal_detail WHERE jurnal_id = ? ORDER BY id', [jurnalId]);
}
const sumAkun = (rows, akunId, sisi) => rows.filter((r) => Number(r.akun_id) === Number(akunId)).reduce((a, r) => a + Number(r[sisi]), 0);

after(async () => {
  if (dbOk && ids.unit) {
    await query('UPDATE unit SET aktif = 0 WHERE id = ?', [ids.unit]).catch(() => {});
    await query('UPDATE nakes SET aktif = 0 WHERE id = ?', [ids.dokter]).catch(() => {});
  }
  server?.close();
  await pool.end();
});

test('Cicilan → pelunasan akhir dengan potongan UMK & denda BA; pembatalan berurutan memulihkan semuanya', opts, async () => {
  await ready();
  const a = await klaimLayak(150000, 120000);
  const ba = (await query("INSERT INTO klaim_ba (no_ba, tgl_ba, jenis_rawat) VALUES (?, ?, 'RJ')", [`BA-PKB-${T}`, HARI])).insertId;
  await query('UPDATE klaim SET ba_id = ? WHERE id = ?', [ba, a.klaimId]);

  // Uang muka klaim 100.000.
  // Bertanggal kemarin → urutan pertama FIFO walau ada UMK lain (data uji lain) bertanggal hari ini.
  const kemarin = (() => { const d = new Date(); d.setDate(d.getDate() - 1); return formatDate(d); })();
  const umk = await call('POST', '/akuntansi/klaim-penerimaan', { jenis: 'UANG_MUKA', tanggal: kemarin, rekening_id: ids.bank.id, nominal: 100000, referensi: `UMK-${T}` });
  assert.equal(umk.status, 201, JSON.stringify(umk.json));
  const jUmk = await barisJurnal(umk.json.data.jurnal.id);
  assert.equal(sumAkun(jUmk, ids.bank.akun_id, 'debit'), 100000);
  assert.equal(sumAkun(jUmk, ids.akun['2-1603'], 'kredit'), 100000);

  // Kandidat memuat klaim A dengan sisa 120.000.
  const kand = await call('GET', `/akuntansi/klaim-penerimaan/kandidat?q=${a.sep}`);
  assert.equal(kand.status, 200);
  assert.equal(kand.json.data[0].sisa_bayar, 120000);

  // Nominal transfer tidak cocok → 400.
  const salah = await call('POST', '/akuntansi/klaim-penerimaan', { jenis: 'PELUNASAN', tanggal: HARI, rekening_id: ids.bank.id, nominal: 49000, items: [{ klaim_id: a.klaimId, jumlah: 50000 }] });
  assert.equal(salah.status, 400, JSON.stringify(salah.json));
  assert.match(salah.json.error.message, /tidak sama dengan/);

  // Cicilan 1: 50.000 (klaim tetap LAYAK, piutang terbayar 50.000, tercatat di kartu piutang).
  const c1 = await call('POST', '/akuntansi/klaim-penerimaan', { jenis: 'PELUNASAN', tanggal: HARI, rekening_id: ids.bank.id, nominal: 50000, items: [{ klaim_id: a.klaimId, jumlah: 50000 }] });
  assert.equal(c1.status, 201, JSON.stringify(c1.json));
  assert.equal(c1.json.data.cicilan, 1);
  let k = await queryOne('SELECT status FROM klaim WHERE id = ?', [a.klaimId]);
  assert.equal(k.status, 'LAYAK');
  let pt = await queryOne('SELECT * FROM piutang WHERE id = ?', [a.piutangId]);
  assert.equal(Number(pt.terbayar), 50000);
  assert.equal(pt.status, 'TERBUKA');
  assert.equal(Number((await queryOne('SELECT SUM(jumlah) AS n FROM piutang_pembayaran WHERE piutang_id = ? AND batal = 0', [a.piutangId])).n), 50000);

  // Jalur lama /klaim/bayar ditolak untuk klaim yang sudah dicicil.
  const lama = await call('POST', '/klaim/bayar', { tanggal: HARI, items: [{ kunjungan_id: a.kid, nominal: 120000 }] });
  assert.equal(lama.status, 409, JSON.stringify(lama.json));

  // Melebihi nominal disetujui → 409.
  const lebih = await call('POST', '/akuntansi/klaim-penerimaan', { jenis: 'PELUNASAN', tanggal: HARI, rekening_id: ids.bank.id, nominal: 80000, items: [{ klaim_id: a.klaimId, jumlah: 80000 }] });
  assert.equal(lebih.status, 409, JSON.stringify(lebih.json));
  assert.match(lebih.json.error.message, /melebihi nominal disetujui/);

  // Potongan UMK melebihi total klaim → 400.
  const potLebih = await call('POST', '/akuntansi/klaim-penerimaan', {
    jenis: 'PELUNASAN', tanggal: HARI, rekening_id: ids.bank.id, nominal: 0, items: [{ klaim_id: a.klaimId, jumlah: 10000 }], potong_uang_muka: 20000,
  });
  assert.equal(potLebih.status, 400, JSON.stringify(potLebih.json));

  // Cicilan 2 = 70.000 → total 120.000 = disetujui → pelunasan akhir otomatis; dipotong UMK 40.000; + denda BA 15.000.
  // Uang masuk = 70.000 + 15.000 − 40.000 = 45.000.
  const c2 = await call('POST', '/akuntansi/klaim-penerimaan', {
    jenis: 'PELUNASAN', tanggal: HARI, rekening_id: ids.bank.id, nominal: 45000, referensi: `SP2D-${T}`,
    items: [{ klaim_id: a.klaimId, jumlah: 70000 }], denda: [{ ba_id: ba, jumlah: 15000 }], potong_uang_muka: 40000,
  });
  assert.equal(c2.status, 201, JSON.stringify(c2.json));
  assert.equal(c2.json.data.lunas, 1);
  const j2 = await barisJurnal(c2.json.data.jurnal.id);
  assert.equal(sumAkun(j2, ids.bank.akun_id, 'debit'), 45000);
  assert.equal(sumAkun(j2, ids.akun['2-1603'], 'debit'), 40000);
  assert.equal(sumAkun(j2, ids.akun['4-1902'], 'debit'), 30000, 'sisa piutang 100.000 − 70.000 ke selisih klaim');
  assert.equal(sumAkun(j2, pt.akun_id, 'kredit'), 100000, 'seluruh sisa piutang dikredit');
  assert.equal(sumAkun(j2, ids.akun['4-2105'], 'kredit'), 15000);
  assert.equal(j2.reduce((x, r) => x + Number(r.debit), 0), j2.reduce((x, r) => x + Number(r.kredit), 0));

  k = await queryOne('SELECT status, nominal_dibayar, tgl_bayar FROM klaim WHERE id = ?', [a.klaimId]);
  assert.equal(k.status, 'DIBAYAR');
  assert.equal(Number(k.nominal_dibayar), 120000);
  pt = await queryOne('SELECT * FROM piutang WHERE id = ?', [a.piutangId]);
  assert.equal(pt.status, 'LUNAS');
  assert.equal(Number(pt.terbayar), 120000);
  assert.equal(Number(pt.dihapus), 30000);
  assert.equal(Number((await queryOne('SELECT terpakai FROM klaim_penerimaan WHERE id = ?', [umk.json.data.id])).terpakai), 40000);
  assert.equal(Number((await queryOne('SELECT denda_diterima FROM klaim_ba WHERE id = ?', [ba])).denda_diterima), 15000);
  // Event klaim.status DIBAYAR tidak membuat jurnal pelunasan kedua.
  await jeda(1200);
  const dobel = await queryOne("SELECT COUNT(*) AS n FROM jurnal WHERE sumber = 'KLAIM' AND ref_id = ? AND ref_tipe = 'klaim:DIBAYAR' AND status = 'POSTED'", [a.klaimId]);
  assert.equal(Number(dobel.n), 0, 'posting KLAIM_DIBAYAR dilewati');
  const gagal = await queryOne("SELECT COUNT(*) AS n FROM akuntansi_posting_gagal WHERE ref_tipe = 'klaim' AND ref_id = ? AND selesai = 0", [a.klaimId]);
  assert.equal(Number(gagal.n), 0);

  // Detail & daftar.
  const det = await call('GET', `/akuntansi/klaim-penerimaan/${c2.json.data.id}`);
  assert.equal(det.status, 200);
  assert.equal(det.json.data.rinci.length, 1);
  assert.equal(det.json.data.uang_muka[0].no_bukti, umk.json.data.no_bukti);
  assert.equal(det.json.data.hambatan_batal, null);
  const det1 = await call('GET', `/akuntansi/klaim-penerimaan/${c1.json.data.id}`);
  assert.match(det1.json.data.hambatan_batal, /cicilan berikutnya/);
  const daftar = await call('GET', `/akuntansi/klaim-penerimaan?q=${a.sep}`);
  assert.equal(daftar.json.data.length, 2);
  assert.ok(daftar.json.meta.saldo_uang_muka >= 60000);

  // BA: denda yang dibukukan tidak bisa diketik ulang; BA tidak bisa dihapus.
  const ubahBa = await call('PATCH', `/klaim/ba/${ba}`, { denda_diterima: 20000, tgl_denda_diterima: HARI });
  assert.equal(ubahBa.status, 409, JSON.stringify(ubahBa.json));
  // Jurnal penerimaan tidak bisa dibalik dari menu Jurnal.
  const balik = await call('POST', `/akuntansi/jurnal/${c2.json.data.jurnal.id}/batal`, { alasan: 'coba balik' });
  assert.equal(balik.status, 409, JSON.stringify(balik.json));

  // Urutan batal: cicilan 1 (ada cicilan sesudahnya) & UMK (sudah terpakai) ditolak.
  assert.equal((await call('POST', `/akuntansi/klaim-penerimaan/${c1.json.data.id}/batal`, { alasan: 'salah input' })).status, 409);
  assert.equal((await call('POST', `/akuntansi/klaim-penerimaan/${umk.json.data.id}/batal`, { alasan: 'salah input' })).status, 409);

  // Batal pelunasan akhir → klaim LAYAK lagi, piutang terbuka (sisa 100.000), UMK & denda BA pulih, jurnal dibalik.
  const b2 = await call('POST', `/akuntansi/klaim-penerimaan/${c2.json.data.id}/batal`, { alasan: 'salah nominal' });
  assert.equal(b2.status, 200, JSON.stringify(b2.json));
  k = await queryOne('SELECT status, nominal_dibayar, tgl_bayar FROM klaim WHERE id = ?', [a.klaimId]);
  assert.equal(k.status, 'LAYAK');
  assert.equal(k.nominal_dibayar, null);
  pt = await queryOne('SELECT * FROM piutang WHERE id = ?', [a.piutangId]);
  assert.equal(pt.status, 'TERBUKA');
  assert.equal(Number(pt.terbayar), 50000);
  assert.equal(Number(pt.dihapus), 0);
  assert.equal(Number((await queryOne('SELECT terpakai FROM klaim_penerimaan WHERE id = ?', [umk.json.data.id])).terpakai), 0);
  assert.equal((await queryOne('SELECT denda_diterima FROM klaim_ba WHERE id = ?', [ba])).denda_diterima, null);
  assert.equal((await queryOne('SELECT status FROM jurnal WHERE id = ?', [c2.json.data.jurnal.id])).status, 'DIBATALKAN');
  assert.equal(Number((await queryOne('SELECT SUM(jumlah) AS n FROM piutang_pembayaran WHERE piutang_id = ? AND batal = 0', [a.piutangId])).n), 50000);

  // Sekarang cicilan 1 & UMK bisa dibatalkan.
  assert.equal((await call('POST', `/akuntansi/klaim-penerimaan/${c1.json.data.id}/batal`, { alasan: 'salah input' })).status, 200);
  assert.equal((await call('POST', `/akuntansi/klaim-penerimaan/${umk.json.data.id}/batal`, { alasan: 'salah input' })).status, 200);
  pt = await queryOne('SELECT * FROM piutang WHERE id = ?', [a.piutangId]);
  assert.equal(Number(pt.terbayar), 0);
  // Setelah semua dibatalkan, jalur lama /klaim/bayar berfungsi lagi dan kartu piutang ikut tercatat.
  const lama2 = await call('POST', '/klaim/bayar', { tanggal: HARI, items: [{ kunjungan_id: a.kid, nominal: 120000 }] });
  assert.equal(lama2.status, 200, JSON.stringify(lama2.json));
  await tunggu(() => queryOne("SELECT id FROM jurnal WHERE sumber = 'KLAIM' AND ref_id = ? AND ref_tipe = 'klaim:DIBAYAR' AND status = 'POSTED'", [a.klaimId]), 'jurnal pelunasan lama tidak terbentuk');
  const pp = await tunggu(() => queryOne('SELECT SUM(jumlah) AS n FROM piutang_pembayaran WHERE piutang_id = ? AND batal = 0 HAVING n > 0', [a.piutangId]), 'kartu piutang tidak mencatat pelunasan');
  assert.equal(Number(pp.n), 120000);
  // Rumus sisa laporan umur piutang (piutang.js umurPiutang): nominal − dihapus − pembayaran s.d. tanggal → 0.
  const sisaUmur = await queryOne(
    `SELECT p.nominal - p.dihapus - COALESCE((SELECT SUM(pp.jumlah) FROM piutang_pembayaran pp WHERE pp.piutang_id = p.id AND pp.batal = 0 AND pp.tanggal <= ?), 0) AS sisa
       FROM piutang p WHERE p.id = ?`,
    [HARI, a.piutangId],
  );
  assert.equal(Number(sisaUmur.sisa), 0, 'klaim lunas tidak lagi muncul di umur piutang');
});

test('Pelunasan akhir lebih bayar (tarif klaim > tarif RS) → kredit selisih; cicilan yang menghabiskan piutang wajib ditandai lunas; klaim non-LAYAK ditolak', opts, async () => {
  await ready();
  const b = await klaimLayak(100000, 130000);
  const habis = await call('POST', '/akuntansi/klaim-penerimaan', { jenis: 'PELUNASAN', tanggal: HARI, rekening_id: ids.bank.id, nominal: 100000, items: [{ klaim_id: b.klaimId, jumlah: 100000 }] });
  assert.equal(habis.status, 409, JSON.stringify(habis.json));
  assert.match(habis.json.error.message, /pelunasan akhir/);

  const ok1 = await call('POST', '/akuntansi/klaim-penerimaan', { jenis: 'PELUNASAN', tanggal: HARI, rekening_id: ids.bank.id, nominal: 130000, items: [{ klaim_id: b.klaimId, jumlah: 130000 }] });
  assert.equal(ok1.status, 201, JSON.stringify(ok1.json));
  const j = await barisJurnal(ok1.json.data.jurnal.id);
  assert.equal(sumAkun(j, ids.akun['4-1902'], 'kredit'), 30000, 'kelebihan bayar dikredit ke selisih klaim');
  const pt = await queryOne('SELECT * FROM piutang WHERE id = ?', [b.piutangId]);
  assert.equal(pt.status, 'LUNAS');
  assert.equal(Number(pt.terbayar), 100000);
  assert.equal(Number(pt.dihapus), 0);
  const pp = await queryOne('SELECT SUM(jumlah) AS n FROM piutang_pembayaran WHERE piutang_id = ? AND batal = 0', [b.piutangId]);
  assert.equal(Number(pp.n), 100000);

  // Pelunasan akhir eksplisit (BPJS membayar kurang dari disetujui & menyatakan final).
  const c = await klaimLayak(200000, 180000);
  const fin = await call('POST', '/akuntansi/klaim-penerimaan', { jenis: 'PELUNASAN', tanggal: HARI, rekening_id: ids.bank.id, nominal: 150000, items: [{ klaim_id: c.klaimId, jumlah: 150000, lunas: true }] });
  assert.equal(fin.status, 201, JSON.stringify(fin.json));
  const k = await queryOne('SELECT status, nominal_dibayar FROM klaim WHERE id = ?', [c.klaimId]);
  assert.equal(k.status, 'DIBAYAR');
  assert.equal(Number(k.nominal_dibayar), 150000);
  const jf = await barisJurnal(fin.json.data.jurnal.id);
  assert.equal(sumAkun(jf, ids.akun['4-1902'], 'debit'), 50000);

  // Klaim yang sudah DIBAYAR / belum LAYAK ditolak.
  const lagi = await call('POST', '/akuntansi/klaim-penerimaan', { jenis: 'PELUNASAN', tanggal: HARI, rekening_id: ids.bank.id, nominal: 1000, items: [{ klaim_id: c.klaimId, jumlah: 1000 }] });
  assert.equal(lagi.status, 409, JSON.stringify(lagi.json));
  const d = await klaimLayak(50000, 50000);
  await query("UPDATE klaim SET status = 'PENDING' WHERE id = ?", [d.klaimId]);
  const pend = await call('POST', '/akuntansi/klaim-penerimaan', { jenis: 'PELUNASAN', tanggal: HARI, rekening_id: ids.bank.id, nominal: 50000, items: [{ klaim_id: d.klaimId, jumlah: 50000 }] });
  assert.equal(pend.status, 409, JSON.stringify(pend.json));
  assert.match(pend.json.error.message, /PENDING/);

  // Denda tanpa BA saja (tanpa klaim) boleh.
  const dn = await call('POST', '/akuntansi/klaim-penerimaan', { jenis: 'PELUNASAN', tanggal: HARI, rekening_id: ids.bank.id, nominal: 7500, denda: [{ ba_id: null, jumlah: 7500 }] });
  assert.equal(dn.status, 201, JSON.stringify(dn.json));
  // Tanggal masa depan ditolak.
  const besok = new Date();
  besok.setDate(besok.getDate() + 1);
  const depan = await call('POST', '/akuntansi/klaim-penerimaan', { jenis: 'UANG_MUKA', tanggal: formatDate(besok), rekening_id: ids.bank.id, nominal: 1000 });
  assert.equal(depan.status, 400, JSON.stringify(depan.json));
});
