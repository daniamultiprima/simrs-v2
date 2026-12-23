/**
 * Uji regresi QA ROUND 2 — AKUNTANSI (temuan pengujian lewat frontend).
 *
 *   DB_PORT=3307 DB_NAME=r2_keuangan node --test tests/qa-r2-akuntansi.test.js
 * Dilewati otomatis bila DB tidak terjangkau. Data uji berawalan "QAR2A".
 *
 *  1. Ringkasan keuangan untuk izin sebagian (kasir: piutang.lihat) tidak membocorkan saldo kas,
 *     utang & laba rugi.
 *  2. Tutup tahun tanpa saldo laba rugi tetap tercatat (penanda), tidak bisa ditutup dua kali,
 *     bulan terkunci, dan bisa dibatalkan.
 *  3. Penerimaan piutang di menu Akuntansi menolak porsi PASIEN (dilunasi lewat Kasir).
 *  4. Impor rekening koran: angka bertanda minus / kurung format Indonesia.
 *  5. Pelepasan aset: akumulasi = penyusutan yang benar-benar dijurnal (bulan dilewati).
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

const T = Date.now().toString().slice(-6);
const ids = { peran: [], pengguna: [], tagihan: [], piutang: [], aset: [] };
const cookies = {};
let server;
let base;
let siap = null;

async function setup() {
  const { createApp } = await import('../src/app.js');
  const { env } = await import('../src/config/env.js');
  assert.notEqual(env.DB_PORT, 3306, 'JANGAN jalankan uji ini terhadap database kerja (3306)');
  const sign = (u) => `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
  cookies.sa = sign(await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'"));
  const peran = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 10, ?)', [`QAR2A_KSR_${T}`, `QAR2A kasir ${T}`, JSON.stringify(['kasir.lihat', 'piutang.lihat', 'laporan.lihat', 'laporan.kasir'])]);
  ids.peran.push(peran.insertId);
  const u = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, 'QAR2A Kasir', 'x', ?)", [`qar2a.ksr.${T}`, peran.insertId]);
  ids.pengguna.push(u.insertId);
  cookies.kasir = sign(await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [u.insertId]));
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
  // COA default dimuat otomatis saat server pertama kali start.
  for (let i = 0; i < 50 && !(await queryOne("SELECT id FROM akun_pemetaan WHERE kunci = 'EKUITAS.SALDO_LABA'")); i++) await new Promise((r) => setTimeout(r, 100));
}
const ready = () => (siap ??= setup());

const call = (siapa, method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookies[siapa], 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    json: await r.json().catch(() => null),
  }));

after(async () => {
  if (dbOk) {
    for (const id of ids.piutang) await query('DELETE FROM piutang WHERE id = ?', [id]).catch(() => {});
    for (const id of ids.tagihan) await query('DELETE FROM tagihan WHERE id = ?', [id]).catch(() => {});
    for (const id of ids.pengguna) await query('DELETE FROM pengguna WHERE id = ?', [id]).catch(() => {});
    for (const id of ids.peran) await query('DELETE FROM peran WHERE id = ?', [id]).catch(() => {});
  }
  server?.close();
  await pool.end();
});

test('Ringkasan keuangan: izin sebagian (piutang.lihat) tidak melihat kas, utang & laba rugi', opts, async () => {
  await ready();
  const k = await call('kasir', 'GET', '/akuntansi/ringkasan');
  assert.equal(k.status, 200, JSON.stringify(k.json));
  const d = k.json.data;
  assert.ok(Array.isArray(d.piutang), 'bagian piutang tetap ada');
  assert.equal(d.kas, null);
  assert.equal(d.total_kas, null);
  assert.equal(d.hutang, null);
  assert.equal(d.bulan_ini, null);
  assert.equal(d.tren, null);
  assert.deepEqual(d.akses, { kas: false, piutang: true, hutang: false, kinerja: false });
  const sa = (await call('sa', 'GET', '/akuntansi/ringkasan')).json.data;
  assert.ok(Array.isArray(sa.kas) && Array.isArray(sa.tren) && sa.hutang && sa.bulan_ini, 'pemegang akuntansi.lihat tetap melihat semua');
});

test('Tutup tahun tanpa saldo laba rugi: penanda, tolak tutup ganda, bulan terkunci, bisa dibatalkan', opts, async () => {
  await ready();
  const th = 2090 + (Number(T) % 10); // tahun kosong (tanpa jurnal)
  try {
    const pv = await call('sa', 'GET', `/akuntansi/tutup-tahun/${th}/pratinjau`);
    assert.equal(pv.json.data.laba_bersih, 0);
    const r1 = await call('sa', 'POST', `/akuntansi/tutup-tahun/${th}`, {});
    assert.equal(r1.status, 200, JSON.stringify(r1.json));
    assert.equal(r1.json.data.jurnal, null, 'laba rugi nol → tanpa jurnal penutup');
    const per = (await call('sa', 'GET', `/akuntansi/periode?tahun=${th}`)).json.data;
    assert.ok(per.jurnal_penutup, 'tahun tercatat sudah ditutup walau tanpa jurnal penutup');
    assert.ok(per.bulan.every((b) => b.status === 'TUTUP'));
    // Sebelumnya: tutup ulang diterima tanpa batas (atau 500 bila ada jurnal penutup).
    assert.equal((await call('sa', 'POST', `/akuntansi/tutup-tahun/${th}`, {})).status, 409);
    // Bulan tidak boleh dibuka satu per satu selama tahun tertutup.
    assert.equal((await call('sa', 'POST', `/akuntansi/periode/${th}/3/buka`, {})).status, 409);
    const b = await call('sa', 'POST', `/akuntansi/tutup-tahun/${th}/batal`, { alasan: 'uji QA round 2' });
    assert.equal(b.status, 200, JSON.stringify(b.json));
    assert.equal((await call('sa', 'GET', `/akuntansi/periode?tahun=${th}`)).json.data.jurnal_penutup, null);
    assert.equal((await call('sa', 'POST', `/akuntansi/tutup-tahun/${th}/batal`, { alasan: 'uji QA round 2' })).status, 409, 'batal tahun yang belum ditutup ditolak');
  } finally {
    await query('DELETE FROM periode_akuntansi WHERE tahun = ?', [th]);
    await query('DELETE FROM akuntansi_pengaturan WHERE kunci = ?', [`tutup_tahun_${th}`]);
  }
});

test('Penerimaan piutang di Akuntansi menolak porsi PASIEN tagihan kasir', opts, async () => {
  await ready();
  const pj = await queryOne("SELECT id FROM penjamin WHERE jenis = 'UMUM' LIMIT 1");
  const akun = await queryOne("SELECT id FROM akun WHERE kode = '1-1201'");
  const rek = await queryOne("SELECT id FROM rekening_kas WHERE aktif = 1 LIMIT 1");
  const t = await query("INSERT INTO tagihan (no_tagihan, penjamin_id, status, total) VALUES (?, ?, 'FINAL', 100000)", [`QAR2A-${T}`, pj.id]);
  ids.tagihan.push(t.insertId);
  const p = await query("INSERT INTO piutang (tagihan_id, porsi, akun_id, tanggal, jatuh_tempo, nominal) VALUES (?, 'PASIEN', ?, CURDATE(), CURDATE(), 100000)", [t.insertId, akun.id]);
  ids.piutang.push(p.insertId);
  const r = await call('sa', 'POST', '/akuntansi/piutang/penerimaan', { tanggal: new Date().toISOString().slice(0, 10), rekening_id: rek.id, alokasi: [{ piutang_id: p.insertId, jumlah: 100000 }] });
  assert.equal(r.status, 409, JSON.stringify(r.json));
  assert.match(r.json.error?.message ?? r.json.message ?? '', /Kasir/);
  assert.equal(Number((await queryOne('SELECT terbayar FROM piutang WHERE id = ?', [p.insertId])).terbayar), 0);
});

test('Impor rekening koran: angka minus & kurung format Indonesia', opts, async () => {
  const { parseAngka } = await import('../src/modules/akuntansi/kasbank.js');
  assert.equal(parseAngka('-1.000.000'), 1_000_000);
  assert.equal(parseAngka('(1.500,50)'), 1500.5);
  assert.equal(parseAngka('Rp 2.750.000,00'), 2_750_000);
  assert.equal(parseAngka('1.000'), 1000);
});

test('Pelepasan aset: akumulasi memakai penyusutan yang dijurnal (bulan dilewati)', opts, async () => {
  await ready();
  // Penyusutan diposting per BULAN untuk seluruh RS → pakai tahun yang Maret-nya belum berjurnal penyusutan aktif
  // (dulu tahun acak 2040–2089 bisa bertabrakan dengan sisa run sebelumnya → 409 "sudah diposting").
  let th = null;
  for (let i = 0; i < 50 && th === null; i++) {
    const y = 2040 + ((Number(T) + i) % 50);
    const ada = await queryOne("SELECT 1 FROM jurnal WHERE sumber = 'PENYUSUTAN' AND ref_tipe = 'periode' AND ref_id = ? AND status IN ('DRAFT','DIAJUKAN','POSTED') LIMIT 1", [y * 100 + 3]);
    if (!ada) th = y;
  }
  assert.ok(th, 'tidak ada tahun uji 2040–2089 yang bebas penyusutan Maret');
  const jurnalUji = [];
  let asetId = null;
  try {
    const a = await call('sa', 'POST', '/akuntansi/aset', { kode: `QAR2A-${T}`, nama: 'QAR2A Laptop uji', kelompok: 'INVENTARIS', tanggal_perolehan: `${th}-01-01`, harga_perolehan: 1_200_000, nilai_residu: 0, umur_bulan: 12 });
    assert.equal(a.status, 201, JSON.stringify(a.json));
    asetId = a.json.data.id;
    // Hanya Maret yang diposting (Januari & Februari dilewati): jadwal akumulasi Maret = 300.000.
    const s = await call('sa', 'POST', '/akuntansi/aset/penyusutan', { tahun: th, bulan: 3 });
    assert.equal(s.status, 200, JSON.stringify(s.json));
    const js = await queryOne("SELECT id FROM jurnal WHERE sumber = 'PENYUSUTAN' AND ref_tipe = 'periode' AND ref_id = ? AND status = 'POSTED'", [th * 100 + 3]);
    if (js) jurnalUji.push(js.id);
    const daftar = (await call('sa', 'GET', '/akuntansi/aset?status=AKTIF')).json.data.find((x) => x.id === asetId);
    assert.equal(Number(daftar.akumulasi), 100_000, 'akumulasi daftar = yang dijurnal');
    const l = await call('sa', 'POST', `/akuntansi/aset/${asetId}/lepas`, { tanggal: `${th}-03-31`, nilai_pelepasan: 0, keterangan: 'uji' });
    assert.equal(l.status, 200, JSON.stringify(l.json));
    jurnalUji.push(l.json.data.jurnal.id);
    assert.equal(l.json.data.nilai_buku, 1_100_000);
    const akum = await queryOne("SELECT d.debit FROM jurnal_detail d JOIN akun a ON a.id = d.akun_id WHERE d.jurnal_id = ? AND a.kode LIKE '1-22%'", [l.json.data.jurnal.id]);
    assert.equal(Number(akum.debit), 100_000, 'akun akumulasi didebit sebesar saldo yang tercatat, bukan jadwal 300.000');
  } finally {
    // Bersihkan agar slot tahun tidak habis & tidak menabrak run berikutnya (jurnal uji selalu seimbang).
    if (asetId) {
      await query('DELETE FROM aset_penyusutan WHERE aset_id = ?', [asetId]).catch(() => {});
      await query('DELETE FROM aset_tetap WHERE id = ?', [asetId]).catch(() => {});
    }
    for (const id of jurnalUji) {
      // Posting penyusutan membuat baris untuk SEMUA aset aktif → hapus semua baris yang menunjuk jurnal uji.
      await query('DELETE FROM aset_penyusutan WHERE jurnal_id = ?', [id]).catch(() => {});
      await query('DELETE FROM jurnal_detail WHERE jurnal_id = ?', [id]).catch(() => {});
      await query('DELETE FROM jurnal WHERE id = ?', [id]).catch(() => {});
    }
  }
});

test('Pemetaan akun: tipe akun sesuai keluarga kunci & pemetaan umum bawaan tidak bisa dihapus', opts, async () => {
  await ready();
  const pendapatan = await queryOne("SELECT id FROM akun WHERE kode = '4-1101'");
  const kas = await queryOne("SELECT id FROM akun WHERE kode = '1-1101'");
  // PIUTANG.* ke akun pendapatan → ditolak (sebelumnya diterima, jurnal diam-diam salah akun).
  const r = await call('sa', 'PUT', '/akuntansi/pemetaan', { items: [{ kunci: 'PIUTANG.UMUM', unit_id: 0, akun_id: pendapatan.id }] });
  assert.equal(r.status, 400, JSON.stringify(r.json));
  assert.equal((await queryOne("SELECT a.kode FROM akun_pemetaan p JOIN akun a ON a.id = p.akun_id WHERE p.kunci = 'PIUTANG.UMUM' AND p.unit_id = 0")).kode, '1-1201');
  assert.equal((await call('sa', 'PUT', '/akuntansi/pemetaan', { items: [{ kunci: 'PENDAPATAN.LAB', unit_id: 0, akun_id: kas.id }] })).status, 400);
  // Pemetaan khusus unit yang sah tetap bisa disimpan & dihapus.
  const unit = await queryOne('SELECT id FROM unit LIMIT 1');
  const beban = await queryOne("SELECT id FROM akun WHERE kode = '5-1104'");
  assert.equal((await call('sa', 'PUT', '/akuntansi/pemetaan', { items: [{ kunci: 'STOK.BEBAN_PEMAKAIAN', unit_id: unit.id, akun_id: beban.id }] })).status, 200);
  const khusus = await queryOne("SELECT id FROM akun_pemetaan WHERE kunci = 'STOK.BEBAN_PEMAKAIAN' AND unit_id = ?", [unit.id]);
  assert.equal((await call('sa', 'DELETE', `/akuntansi/pemetaan/${khusus.id}`)).status, 200);
  const umum = await queryOne("SELECT id FROM akun_pemetaan WHERE kunci = 'KAS.TUNAI' AND unit_id = 0");
  assert.equal((await call('sa', 'DELETE', `/akuntansi/pemetaan/${umum.id}`)).status, 409);
  assert.ok(await queryOne('SELECT id FROM akun_pemetaan WHERE id = ?', [umum.id]));
});

test('Penerimaan piutang di Akuntansi menolak piutang klaim BPJS (dilunasi lewat modul Klaim)', opts, async () => {
  await ready();
  const pj = await queryOne("SELECT id FROM penjamin WHERE jenis = 'BPJS' LIMIT 1");
  const akun = await queryOne("SELECT id FROM akun WHERE kode = '1-1210'");
  const rek = await queryOne('SELECT id FROM rekening_kas WHERE aktif = 1 LIMIT 1');
  const t = await query("INSERT INTO tagihan (no_tagihan, penjamin_id, status, total, ditanggung) VALUES (?, ?, 'FINAL', 250000, 250000)", [`QAR2B-${T}`, pj.id]);
  ids.tagihan.push(t.insertId);
  const p = await query("INSERT INTO piutang (tagihan_id, porsi, penjamin_id, akun_id, tanggal, jatuh_tempo, nominal, status_klaim) VALUES (?, 'PENJAMIN', ?, ?, CURDATE(), CURDATE(), 250000, 'BELUM_DIAJUKAN')", [t.insertId, pj.id, akun.id]);
  ids.piutang.push(p.insertId);
  const r = await call('sa', 'POST', '/akuntansi/piutang/penerimaan', { tanggal: new Date().toISOString().slice(0, 10), rekening_id: rek.id, alokasi: [{ piutang_id: p.insertId, jumlah: 250000 }] });
  assert.equal(r.status, 409, JSON.stringify(r.json));
  assert.equal(Number((await queryOne('SELECT terbayar FROM piutang WHERE id = ?', [p.insertId])).terbayar), 0);
});

test('Batal jurnal dari menu Jurnal: buku pembantu ikut dipulihkan / ditolak bila dikelola menu lain', opts, async () => {
  await ready();
  const hari = new Date().toISOString().slice(0, 10);
  const rek = await queryOne("SELECT id FROM rekening_kas WHERE kode = 'BANK-1'");
  const beban = await queryOne("SELECT id FROM akun WHERE kode = '5-2101'");
  // Utang manual → batal jurnal ditolak (kartu utang tidak akan ikut).
  const h = await call('sa', 'POST', '/akuntansi/hutang', { pemasok: `QAR2A PLN ${T}`, tanggal: hari, jatuh_tempo: hari, nominal: 123456, akun_debit_id: beban.id });
  assert.equal(h.status, 201, JSON.stringify(h.json));
  const jh = await queryOne("SELECT id FROM jurnal WHERE sumber = 'HUTANG_MANUAL' AND ref_id = ?", [h.json.data.id]);
  const b1 = await call('sa', 'POST', `/akuntansi/jurnal/${jh.id}/batal`, { alasan: 'uji QA batal utang' });
  assert.equal(b1.status, 409, JSON.stringify(b1.json));
  assert.equal((await queryOne('SELECT status FROM jurnal WHERE id = ?', [jh.id])).status, 'POSTED');
  // Penerimaan piutang penjamin → batal jurnal memulihkan kartu piutang.
  const pj = (await query("INSERT INTO penjamin (kode, nama, jenis) VALUES (?, ?, 'PERUSAHAAN')", [`QAR2A${T}`, `PT QAR2A ${T}`])).insertId;
  const akun = await queryOne("SELECT id FROM akun WHERE kode = '1-1221'");
  const t = await query("INSERT INTO tagihan (no_tagihan, penjamin_id, status, total, ditanggung) VALUES (?, ?, 'FINAL', 80000, 80000)", [`QAR2C-${T}`, pj]);
  ids.tagihan.push(t.insertId);
  const p = await query("INSERT INTO piutang (tagihan_id, porsi, penjamin_id, akun_id, tanggal, jatuh_tempo, nominal) VALUES (?, 'PENJAMIN', ?, ?, CURDATE(), CURDATE(), 80000)", [t.insertId, pj, akun.id]);
  ids.piutang.push(p.insertId);
  const pn = await call('sa', 'POST', '/akuntansi/piutang/penerimaan', { tanggal: hari, rekening_id: rek.id, alokasi: [{ piutang_id: p.insertId, jumlah: 80000 }] });
  assert.equal(pn.status, 200, JSON.stringify(pn.json));
  assert.equal((await queryOne('SELECT status FROM piutang WHERE id = ?', [p.insertId])).status, 'LUNAS');
  const b2 = await call('sa', 'POST', `/akuntansi/jurnal/${pn.json.data.jurnal.id}/batal`, { alasan: 'uji QA salah alokasi' });
  assert.equal(b2.status, 200, JSON.stringify(b2.json));
  const after2 = await queryOne('SELECT status, terbayar FROM piutang WHERE id = ?', [p.insertId]);
  assert.deepEqual([after2.status, Number(after2.terbayar)], ['TERBUKA', 0], 'kartu piutang kembali terbuka sesuai buku besar');
  await query('DELETE FROM piutang_pembayaran WHERE piutang_id = ?', [p.insertId]);
  await query('UPDATE penjamin SET aktif = 0 WHERE id = ?', [pj]);
});
