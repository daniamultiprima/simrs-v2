/**
 * Uji PAKET F1 — e-METERAI (N3-08) & CICILAN PIUTANG PASIEN (N3-10).
 *
 *  e-Meterai: kuitansi > Rp5 juta ditandai PERLU (≤ ambang tidak); tanpa integrasi → 503 INTEGRASI_NONAKTIF
 *  + status untuk peringatan; dengan distributor tiruan → TERBUBUH (nomor seri, PDF tersimpan) & jurnal bea
 *  meterai SEIMBANG; pembubuhan manual + nomor seri ganda 409; kuitansi batal → DIBATALKAN.
 *  Cicilan: jadwal (murni), ajukan → setujui (pemisahan tugas) → bayar lewat kasir (jurnal pelunasan
 *  piutang seimbang) → alokasi angsuran → LUNAS; pembatalan kuitansi mengoreksi; aging & pengingat.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/emeterai-cicilan-f1.test.js
 * Dilewati bila DB tidak terjangkau / DB_PORT=3306. Data uji berawalan "UJIF1".
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, transaction, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { formatDate } = await import('../src/utils/date.js');
const C = await import('../src/modules/cicilan/cicilan.calc.js');
const { terbilang } = await import('../src/modules/emeterai/emeterai.pdf.js');
const { wajibMeterai } = await import('../src/modules/emeterai/emeterai.service.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM emeterai_dokumen LIMIT 1');
    await queryOne('SELECT 1 FROM cicilan_rencana LIMIT 1');
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306, migrasi 725–729) tidak tersedia' };
const T = Date.now().toString(36).slice(-5).toUpperCase();
const HARI = formatDate();
const cookies = {};
const ids = {};
let server;
let base;
let siap = null;
let n = 0;
let tiruan = null;
let integrasiLama;

async function cookieUntuk(username) {
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE username = ? AND aktif = 1', [username]);
  if (!u) return null;
  return `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
}

async function call(siapa, method, path, body, { form } = {}) {
  const headers = { 'X-Requested-With': 'simrs', Cookie: cookies[siapa] };
  let payload;
  if (form) payload = form;
  else if (body) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(base + path, { method, headers, body: payload });
  const buf = Buffer.from(await res.arrayBuffer());
  let json = null;
  try {
    json = JSON.parse(buf.toString('utf8'));
  } catch {
    json = null;
  }
  return { status: res.status, json, buf, type: res.headers.get('content-type') };
}

function persiapan() {
  siap ??= (async () => {
    const { createApp } = await import('../src/app.js');
    cookies.sa = await cookieUntuk('admin');
    cookies.kasir = (await cookieUntuk('kasir.lina')) ?? cookies.sa;
    cookies.keu = (await cookieUntuk('keu.hendra')) ?? cookies.sa;
    server = createApp().listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
    ids.unit = (await query("INSERT INTO unit (kode, nama, jenis, prefix_antrean) VALUES (?, 'Poli Uji F1', 'POLI', 'Q')", [`UJIF1${T}`])).insertId;
    ids.dokter = (await query("INSERT INTO nakes (kode, nama, profesi) VALUES (?, 'UJIF1 DOKTER', 'DOKTER')", [`UJIF1D${T}`])).insertId;
    ids.umum = (await queryOne("SELECT id FROM penjamin WHERE jenis = 'UMUM' ORDER BY id LIMIT 1")).id;
    integrasiLama = await queryOne("SELECT * FROM integrasi WHERE kode = 'EMETERAI'");
  })();
  return siap;
}

const tunggu = async (fn, pesan) => {
  for (let i = 0; i < 80; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(pesan);
};

/** Tagihan pasien umum FINAL bernilai `nominal`. */
async function tagihanFinal(nominal) {
  n += 1;
  const pasienId = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, no_hp) VALUES (?, ?, 'L', '1980-01-01', '081234567890')", [`F${T}${n}`, `UJIF1 PASIEN ${n}`])).insertId;
  const kid = (await query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status) VALUES (?, ?, 'RJ', ?, ?, ?, 'SELESAI')",
    [`UJIF1-${T}-${n}`, pasienId, ids.unit, ids.dokter, ids.umum],
  )).insertId;
  const { addItem } = await import('../src/modules/billing/billing.core.js');
  const tid = await transaction((conn) => addItem(conn, { kunjunganId: kid, sumber: 'ADMINISTRASI', deskripsi: 'UJIF1 layanan', qty: 1, harga: nominal }));
  const f = await call('sa', 'POST', `/billing/tagihan/${tid}/final`);
  assert.equal(f.status, 200, JSON.stringify(f.json));
  await tunggu(() => queryOne("SELECT id FROM piutang WHERE tagihan_id = ? AND porsi = 'PASIEN'", [tid]), 'piutang pasien tidak terbentuk');
  return { tid, pasienId };
}
async function bayar(tid, jumlah, siapa = 'kasir') {
  const r = await call(siapa, 'POST', `/billing/tagihan/${tid}/bayar`, { metode: 'TUNAI', jumlah, uang_diterima: jumlah });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json.data;
}
async function assertJurnalSeimbang(sumber, refTipe, refId) {
  const j = await tunggu(() => queryOne("SELECT id FROM jurnal WHERE sumber = ? AND ref_tipe = ? AND ref_id = ? AND status = 'POSTED'", [sumber, refTipe, refId]), `jurnal ${sumber} #${refId} tidak terbentuk`);
  const d = await query('SELECT d.debit, d.kredit, a.kode FROM jurnal_detail d JOIN akun a ON a.id = d.akun_id WHERE d.jurnal_id = ?', [j.id]);
  const D = d.reduce((s, x) => s + Math.round(Number(x.debit) * 100), 0);
  const K = d.reduce((s, x) => s + Math.round(Number(x.kredit) * 100), 0);
  assert.equal(D, K, `jurnal ${sumber} seimbang`);
  return { id: j.id, baris: d, total: D / 100 };
}

async function aturIntegrasiEmeterai(aktif) {
  const { encryptSecret } = await import('../src/core/vault.js');
  const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
  const k = tiruan.konfigurasi();
  await query(
    `INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES ('EMETERAI', ?, 'DEV', ?, ?)
     ON DUPLICATE KEY UPDATE aktif = VALUES(aktif), mode = VALUES(mode), konfigurasi = VALUES(konfigurasi), rahasia = VALUES(rahasia)`,
    [aktif ? 1 : 0, JSON.stringify(k.konfigurasi), encryptSecret(k.rahasia)],
  );
  invalidateIntegrasi('EMETERAI');
}

after(async () => {
  if (dbOk && base) {
    const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
    if (integrasiLama) await query('UPDATE integrasi SET aktif = ?, mode = ?, konfigurasi = ?, rahasia = ? WHERE kode = ?', [integrasiLama.aktif, integrasiLama.mode, JSON.stringify(integrasiLama.konfigurasi ?? {}), integrasiLama.rahasia, 'EMETERAI']).catch(() => {});
    else await query("DELETE FROM integrasi WHERE kode = 'EMETERAI'").catch(() => {});
    invalidateIntegrasi('EMETERAI');
    await query('UPDATE unit SET aktif = 0 WHERE id = ?', [ids.unit]).catch(() => {});
    await query('UPDATE nakes SET aktif = 0 WHERE id = ?', [ids.dokter]).catch(() => {});
  }
  await tiruan?.close();
  server?.close();
  await pool.end();
});

// =============================================================================
// Fungsi murni
// =============================================================================
test('Terbilang & ambang meterai (> Rp5 juta)', () => {
  assert.equal(terbilang(1_500_000), 'satu juta lima ratus ribu');
  assert.equal(terbilang(5_000_001), 'lima juta satu');
  assert.equal(terbilang(11), 'sebelas');
  assert.equal(terbilang(1_115), 'seribu seratus lima belas');
  assert.equal(wajibMeterai(5_000_000, 5_000_000), false, 'tepat Rp5 juta bukan objek');
  assert.equal(wajibMeterai(5_000_001, 5_000_000), true);
});

test('Jadwal angsuran, validasi jadwal manual, alokasi pembayaran, kelompok umur', () => {
  const j = C.susunJadwal({ total: 1_000_001, jumlah: 3, mulai: '2026-01-31' });
  assert.deepEqual(j.map((a) => a.nominal), [333_335, 333_333, 333_333]);
  assert.deepEqual(j.map((a) => a.jatuh_tempo), ['2026-01-31', '2026-02-28', '2026-03-31']);
  assert.equal(C.susunJadwal({ total: 300, jumlah: 3, mulai: '2026-01-01', interval: 'MINGGUAN' })[2].jatuh_tempo, '2026-01-15');
  assert.throws(() => C.susunJadwal({ total: 2, jumlah: 3, mulai: '2026-01-01' }));
  assert.match(C.cekJadwal([{ jatuh_tempo: '2026-02-01', nominal: 50 }], 100, '2026-01-01'), /harus sama/);
  assert.match(C.cekJadwal([{ jatuh_tempo: '2025-12-01', nominal: 100 }], 100, '2026-01-01'), /sebelum hari ini/);
  assert.match(C.cekJadwal([{ jatuh_tempo: '2026-02-01', nominal: 50 }, { jatuh_tempo: '2026-02-01', nominal: 50 }], 100, '2026-01-01'), /setelah angsuran sebelumnya/);
  assert.equal(C.cekJadwal([{ jatuh_tempo: '2026-02-01', nominal: 50 }, { jatuh_tempo: '2026-03-01', nominal: 50 }], 100, '2026-01-01'), null);
  assert.deepEqual(C.alokasi([{ ke: 1, nominal: 100 }, { ke: 2, nominal: 100 }], 150).map((a) => [a.terbayar, a.status]), [[100, 'LUNAS'], [50, 'SEBAGIAN']]);
  assert.deepEqual(C.alokasi([{ ke: 1, nominal: 100 }], 0).map((a) => a.status), ['BELUM']);
  assert.deepEqual([C.bucketLewat(0), C.bucketLewat(1), C.bucketLewat(45), C.bucketLewat(91)], ['belum', '1_30', '31_60', 'gt_90']);
});

// =============================================================================
// e-Meterai
// =============================================================================
test('e-Meterai: penandaan kuitansi > ambang, nonaktif 503, distributor tiruan → TERBUBUH + jurnal seimbang, manual, batal', opts, async () => {
  await persiapan();
  const { distributorEmeterai } = await import('../scripts/mock-integrasi/f1-tiruan.js');
  tiruan = await distributorEmeterai();
  // Integrasi nonaktif.
  await aturIntegrasiEmeterai(false);

  const kecil = await tagihanFinal(5_000_000);
  const bk = await bayar(kecil.tid, 5_000_000);
  const besar = await tagihanFinal(12_000_000);
  const b1 = await bayar(besar.tid, 6_000_000);
  const b2 = await bayar(besar.tid, 6_000_000);
  const d1 = await tunggu(() => queryOne("SELECT * FROM emeterai_dokumen WHERE jenis_dokumen = 'KUITANSI' AND ref_id = ?", [b1.pembayaran_id]), 'kuitansi tidak ditandai');
  assert.equal(d1.status, 'PERLU');
  assert.equal(Number(d1.nominal), 6_000_000);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await queryOne("SELECT id FROM emeterai_dokumen WHERE jenis_dokumen = 'KUITANSI' AND ref_id = ?", [bk.pembayaran_id]), null, 'tepat Rp5 juta tidak wajib');

  const st = await call('kasir', 'GET', `/emeterai/status?jenis=KUITANSI&ref_id=${b1.pembayaran_id}`);
  assert.equal(st.status, 200);
  assert.equal(st.json.data.integrasi_aktif, false);
  assert.equal(st.json.data.dokumen.status, 'PERLU');
  assert.equal((await call('kasir', 'GET', '/emeterai/status?jenis=X&ref_id=1')).status, 400);
  const nonaktif = await call('kasir', 'POST', `/emeterai/${d1.id}/proses`);
  assert.equal(nonaktif.status, 503);
  assert.equal(nonaktif.json.error.code, 'INTEGRASI_NONAKTIF');
  if (cookies.kasir !== cookies.sa) assert.equal((await call('kasir', 'PUT', '/emeterai/pengaturan', { ambang: 1, tarif: 1, kuitansi: true, invoice_penjamin: true, bukukan_biaya: true })).status, 403);
  const asli = await call('kasir', 'GET', `/emeterai/${d1.id}/pdf-asli`);
  assert.equal(asli.status, 200);
  assert.equal(asli.buf.subarray(0, 5).toString('latin1'), '%PDF-');

  // Integrasi aktif → bubuh lewat distributor tiruan.
  await aturIntegrasiEmeterai(true);
  tiruan.st.gagal = 1;
  const g = await call('kasir', 'POST', `/emeterai/${d1.id}/proses`);
  assert.equal(g.status, 502, JSON.stringify(g.json));
  assert.equal((await queryOne('SELECT status FROM emeterai_dokumen WHERE id = ?', [d1.id])).status, 'GAGAL');
  const p = await call('kasir', 'POST', `/emeterai/${d1.id}/proses`);
  assert.equal(p.status, 200, JSON.stringify(p.json));
  assert.equal(p.json.data.status, 'TERBUBUH');
  assert.equal(p.json.data.cara, 'INTEGRASI');
  assert.ok(p.json.data.nomor_seri);
  assert.equal(Number(p.json.data.biaya), 10_000);
  assert.equal((await call('kasir', 'POST', `/emeterai/${d1.id}/proses`)).status, 409, 'tidak dibubuhkan dua kali');
  const pdf = await call('kasir', 'GET', `/emeterai/${d1.id}/pdf`);
  assert.equal(pdf.status, 200);
  assert.ok(pdf.buf.toString('latin1').includes(`e-meterai ${p.json.data.nomor_seri}`));
  const j = await assertJurnalSeimbang('EMETERAI', 'emeterai_dokumen', d1.id);
  assert.equal(j.total, 10_000);
  assert.ok(j.baris.some((x) => x.kode === '5-2210' && Number(x.debit) === 10_000), 'Dr Beban bea meterai');
  assert.ok(tiruan.st.diterima.some((x) => x.nomor_dokumen === d1.nomor_dokumen && x.nominal === 6_000_000));

  // Pembubuhan manual dengan PDF + nomor seri; seri ganda ditolak.
  const d2 = await tunggu(() => queryOne("SELECT * FROM emeterai_dokumen WHERE jenis_dokumen = 'KUITANSI' AND ref_id = ?", [b2.pembayaran_id]), 'kuitansi kedua tidak ditandai');
  const formGanda = new FormData();
  formGanda.append('nomor_seri', p.json.data.nomor_seri);
  assert.equal((await call('kasir', 'POST', `/emeterai/${d2.id}/manual`, null, { form: formGanda })).status, 409);
  const formSalah = new FormData();
  formSalah.append('nomor_seri', 'ab');
  assert.equal((await call('kasir', 'POST', `/emeterai/${d2.id}/manual`, null, { form: formSalah })).status, 422);
  const form = new FormData();
  form.append('nomor_seri', `MAN${T}0001`);
  form.append('file', new Blob([Buffer.from('%PDF-1.4\n% uji meterai manual\n%%EOF\n')], { type: 'application/pdf' }), 'kuitansi.pdf');
  const m = await call('kasir', 'POST', `/emeterai/${d2.id}/manual`, null, { form });
  assert.equal(m.status, 200, JSON.stringify(m.json));
  assert.equal(m.json.data.cara, 'MANUAL');
  assert.ok(m.json.data.lampiran_id);
  await assertJurnalSeimbang('EMETERAI', 'emeterai_dokumen', d2.id);

  // Kuitansi > ambang dibatalkan sebelum bermeterai → DIBATALKAN.
  const lain = await tagihanFinal(7_000_000);
  const b3 = await bayar(lain.tid, 7_000_000);
  const d3 = await tunggu(() => queryOne("SELECT * FROM emeterai_dokumen WHERE jenis_dokumen = 'KUITANSI' AND ref_id = ?", [b3.pembayaran_id]), 'kuitansi ketiga tidak ditandai');
  const bt = await call('sa', 'POST', `/billing/pembayaran/${b3.pembayaran_id}/batal`, { alasan: 'uji batal kuitansi' });
  assert.equal(bt.status, 200, JSON.stringify(bt.json));
  await tunggu(async () => (await queryOne('SELECT status FROM emeterai_dokumen WHERE id = ?', [d3.id])).status === 'DIBATALKAN', 'dokumen tidak dibatalkan');
  const daftar = await call('kasir', 'GET', '/emeterai?status=BELUM');
  assert.equal(daftar.status, 200);
  assert.ok(!daftar.json.data.some((d) => d.id === d1.id), 'yang sudah bermeterai tidak di daftar BELUM');
});

// =============================================================================
// Cicilan
// =============================================================================
test('Cicilan: ajukan → setujui (beda petugas) → bayar via kasir → alokasi & LUNAS; batal kuitansi mengoreksi; aging & pengingat', opts, async () => {
  await persiapan();
  const t = await tagihanFinal(3_000_000);
  const terbuka = await (async () => {
    n += 1;
    const pid = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, 'P', '1990-01-01')", [`G${T}${n}`, `UJIF1 PASIEN TERBUKA ${n}`])).insertId;
    const kid = (await query("INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status) VALUES (?, ?, 'RJ', ?, ?, ?, 'DILAYANI')", [`UJIF1-${T}-T${n}`, pid, ids.unit, ids.dokter, ids.umum])).insertId;
    const { addItem } = await import('../src/modules/billing/billing.core.js');
    return transaction((conn) => addItem(conn, { kunjunganId: kid, sumber: 'ADMINISTRASI', deskripsi: 'UJIF1 terbuka', qty: 1, harga: 100000 }));
  })();
  assert.equal((await call('kasir', 'POST', '/cicilan', { tagihan_id: terbuka, alasan: 'uji', jumlah_angsuran: 2 })).status, 409, 'tagihan TERBUKA ditolak');
  assert.equal((await call('kasir', 'POST', '/cicilan', { tagihan_id: t.tid, alasan: 'uji' })).status, 422, 'jumlah/jadwal wajib');
  const salah = await call('kasir', 'POST', '/cicilan', { tagihan_id: t.tid, alasan: 'uji', angsuran: [{ jatuh_tempo: HARI, nominal: 1000 }] });
  assert.equal(salah.status, 422);
  assert.match(salah.json.error.message, /harus sama/);
  assert.equal((await call('kasir', 'POST', '/cicilan', { tagihan_id: t.tid, alasan: 'uji', jumlah_angsuran: 2, jaminan_jenis: 'BPKB' })).status, 422, 'keterangan jaminan wajib');

  const aj = await call('kasir', 'POST', '/cicilan', { tagihan_id: t.tid, alasan: 'Pasien belum mampu melunasi saat pulang', jumlah_angsuran: 3, mulai: HARI, jaminan_jenis: 'KTP', jaminan_keterangan: 'Fotokopi KTP penanggung', penanggung_nama: 'Istri', penanggung_hp: '081234567890' });
  assert.equal(aj.status, 201, JSON.stringify(aj.json));
  const id = aj.json.data.id;
  assert.equal(aj.json.data.status, 'DIAJUKAN');
  assert.equal(aj.json.data.total, 3_000_000);
  assert.deepEqual(aj.json.data.angsuran.map((a) => a.nominal), [1_000_000, 1_000_000, 1_000_000]);
  assert.equal((await call('kasir', 'POST', '/cicilan', { tagihan_id: t.tid, alasan: 'dobel', jumlah_angsuran: 1 })).status, 409, 'satu rencana berjalan per tagihan');
  if (cookies.kasir !== cookies.sa) assert.equal((await call('kasir', 'POST', `/cicilan/${id}/setujui`, {})).status, 403, 'kasir tidak berhak menyetujui');
  if (cookies.keu !== cookies.sa) {
    // Pengaju = penyetuju ditolak (pemisahan tugas).
    const t2 = await tagihanFinal(500_000);
    const a2 = await call('keu', 'POST', '/cicilan', { tagihan_id: t2.tid, alasan: 'uji pemisahan', jumlah_angsuran: 1 });
    assert.equal(a2.status, 201, JSON.stringify(a2.json));
    assert.equal((await call('keu', 'POST', `/cicilan/${a2.json.data.id}/setujui`, {})).status, 403);
    assert.equal((await call('keu', 'POST', `/cicilan/${a2.json.data.id}/tolak`, { catatan: '' })).status, 422);
    assert.equal((await call('sa', 'POST', `/cicilan/${a2.json.data.id}/tolak`, { catatan: 'Tidak memenuhi syarat' })).json.data.status, 'DITOLAK');
  }
  const s = await call('keu', 'POST', `/cicilan/${id}/setujui`, { catatan: 'Disetujui' });
  assert.equal(s.status, 200, JSON.stringify(s.json));
  assert.equal(s.json.data.status, 'AKTIF');

  const p1 = await bayar(t.tid, 1_200_000);
  await assertJurnalSeimbang('PEMBAYARAN', 'pembayaran', p1.pembayaran_id);
  const d1 = await tunggu(async () => {
    const d = (await call('kasir', 'GET', `/cicilan/${id}`)).json.data;
    return d.terbayar === 1_200_000 ? d : null;
  }, 'alokasi angsuran tidak terbarui');
  assert.deepEqual(d1.angsuran.map((a) => [a.status, a.terbayar]), [['LUNAS', 1_000_000], ['SEBAGIAN', 200_000], ['BELUM', 0]]);
  assert.equal(d1.selisih_tagihan, false);

  const p2 = await bayar(t.tid, 1_800_000);
  await tunggu(async () => (await queryOne('SELECT status FROM cicilan_rencana WHERE id = ?', [id])).status === 'LUNAS', 'rencana tidak LUNAS');
  const piutang = await queryOne("SELECT status, terbayar FROM piutang WHERE tagihan_id = ? AND porsi = 'PASIEN'", [t.tid]);
  await tunggu(async () => (await queryOne("SELECT status FROM piutang WHERE tagihan_id = ? AND porsi = 'PASIEN'", [t.tid])).status === 'LUNAS', `piutang tidak lunas (${JSON.stringify(piutang)})`);

  // Pembatalan kuitansi terakhir → rencana kembali AKTIF dan angsuran dikoreksi.
  const bt = await call('sa', 'POST', `/billing/pembayaran/${p2.pembayaran_id}/batal`, { alasan: 'uji koreksi cicilan' });
  assert.equal(bt.status, 200, JSON.stringify(bt.json));
  const d2 = await tunggu(async () => {
    const d = (await call('kasir', 'GET', `/cicilan/${id}`)).json.data;
    return d.status === 'AKTIF' && d.terbayar === 1_200_000 ? d : null;
  }, 'pembatalan tidak mengoreksi alokasi');
  assert.equal(d2.angsuran[2].status, 'BELUM');

  // Aging per pasien memuat sisa angsuran.
  const ag = await call('kasir', 'GET', '/cicilan/aging');
  const baris = ag.json.data.rows.find((r) => r.pasien_id === t.pasienId);
  assert.equal(baris.total, 1_800_000);
  assert.equal(baris.rencana, 1);

  // Pengingat jatuh tempo (angsuran ke-1 jatuh tempo hari ini sudah lunas; ke-2 dipercepat ke besok).
  await query('UPDATE cicilan_angsuran SET jatuh_tempo = DATE_ADD(CURDATE(), INTERVAL 1 DAY) WHERE rencana_id = ? AND ke = 2', [id]);
  await query('INSERT INTO pasien_notifikasi (pasien_id, izin_wa, izin_email) VALUES (?, 1, 0) ON DUPLICATE KEY UPDATE izin_wa = 1', [t.pasienId]);
  const ang2 = await queryOne('SELECT id FROM cicilan_angsuran WHERE rencana_id = ? AND ke = 2', [id]);
  const pg = await call('keu', 'POST', '/cicilan/pengingat/jalankan');
  assert.equal(pg.status, 200, JSON.stringify(pg.json));
  const notif = await queryOne("SELECT * FROM notifikasi_antrian WHERE ref_tipe = 'cicilan_h' AND ref_id = ? AND template_kode = 'CICILAN_JATUH_TEMPO_WA'", [ang2.id]);
  assert.ok(notif, 'pengingat diantrikan');
  assert.match(notif.isi, /angsuran ke-2/);
  assert.match(notif.isi, /Rp800\.000/);
  await call('keu', 'POST', '/cicilan/pengingat/jalankan');
  assert.equal(Number((await queryOne("SELECT COUNT(*) AS n FROM notifikasi_antrian WHERE ref_tipe = 'cicilan_h' AND ref_id = ?", [ang2.id])).n), 1, 'tidak dikirim dobel');
  await query("UPDATE notifikasi_antrian SET status = 'DIBATALKAN' WHERE ref_tipe = 'cicilan_h' AND ref_id = ?", [ang2.id]);

  const btl = await call('kasir', 'POST', `/cicilan/${id}/batal`, { alasan: 'uji batal rencana' });
  assert.equal(btl.status, 200);
  assert.equal(btl.json.data.status, 'BATAL');
  assert.equal((await call('kasir', 'GET', '/cicilan/999999999')).status, 404);
});
