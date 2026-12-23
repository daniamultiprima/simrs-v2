/**
 * Uji FARMASI KLINIS & KESELAMATAN OBAT (migrasi 651–654).
 *
 *  1. Fungsi murni: DDD (WHO ATC/DDD), DDD/100 hari rawat, Naranjo, dosis UDD, tall-man,
 *     evaluasi formularium (non-formularium, restriksi layanan/spesialis/ICD/indikasi/jumlah),
 *     wajib PPRA (Reserve; Watch sesuai kebijakan) & status persetujuan (disetujui/darurat/perlu/ditolak).
 *  2. E2E di dalam proses (createApp().listen(0) + cookie JWT) terhadap DATABASE UJI:
 *     formularium & atribut keselamatan → resep antibiotik ditolak 409 PPRA → permintaan darurat →
 *     resep lolos (permintaan tertaut) → pengaju tidak boleh memutuskan sendiri → Tim PPRA menyetujui →
 *     evaluasi Gyssens & laporan; MESO: PATCH parsial tidak menurunkan "serius", kunjungan pasien lain
 *     ditolak, final tanpa Naranjo ditolak; PTO: rekomendasi tidak boleh dikosongkan bila ada DRP.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/farmasi-klinis.test.js
 *
 * Bagian E2E dilewati bila DB tidak terjangkau, migrasi 651/652 belum ada, atau DB_PORT=3306
 * (database kerja). Data uji berawalan "UJIFK" dan dibersihkan di akhir.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const rules = await import('../src/modules/farmasi-klinis/farmasi-klinis.rules.js');
const kes = await import('../src/modules/farmasi-klinis/keselamatan.service.js');
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { formatDate, formatDateTime } = await import('../src/utils/date.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM ppra_permintaan LIMIT 1');
    await queryOne('SELECT 1 FROM meso_laporan LIMIT 1');
    await queryOne("SELECT id FROM pengguna WHERE username = 'admin'");
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 651/652 tidak tersedia' };

// =============================================================================
// FUNGSI MURNI
// =============================================================================
test('DDD: dari kekuatan (mg→g), dari kandungan per satuan, data kurang → null', () => {
  // Amoksisilin 500 mg × 30 kapsul = 15 g; DDD oral 1,5 g → 10 DDD.
  assert.equal(rules.hitungDdd({ qty: 30, kekuatan: '500 mg', ddd_nilai: 1.5, ddd_satuan: 'g' }), 10);
  // Seftriakson vial 1 g (kandungan_ddd 1) × 6 vial; DDD parenteral 2 g → 3 DDD.
  assert.equal(rules.hitungDdd({ qty: 6, kandungan_ddd: 1, ddd_nilai: 2, ddd_satuan: 'g' }), 3);
  assert.equal(rules.hitungDdd({ qty: 6, kekuatan: '1 g', ddd_nilai: null, ddd_satuan: 'g' }), null);
  assert.equal(rules.hitungDdd({ qty: 6, kekuatan: 'tidak terbaca', ddd_nilai: 2, ddd_satuan: 'g' }), null);
  assert.equal(rules.dddPer100(10, 200), 5);
  assert.equal(rules.dddPer100(10, 0), null);
});

test('Naranjo: skor & kategori (≥9 pasti, 5–8 kemungkinan besar, 1–4 mungkin, ≤0 meragukan)', () => {
  const j = ['YA', 'YA', 'YA', 'TIDAK_TAHU', 'TIDAK', 'TIDAK_TAHU', 'TIDAK_TAHU', 'TIDAK_TAHU', 'TIDAK', 'YA'];
  assert.deepEqual(rules.skorNaranjo(j), { skor: 7, kategori: 'KEMUNGKINAN_BESAR' });
  assert.deepEqual(rules.skorNaranjo(Array(10).fill(null)), { skor: 0, kategori: 'MERAGUKAN' });
  assert.equal(rules.skorNaranjo(['YA', 'YA', 'YA', 'YA', 'TIDAK', 'TIDAK', 'YA', 'YA', 'YA', 'YA']).kategori, 'PASTI');
  assert.equal(rules.skorNaranjo(['TIDAK', 'TIDAK', 'TIDAK', 'TIDAK', 'YA']).skor, -3);
});

test('Dosis UDD dari teks dosis eMAR', () => {
  assert.equal(rules.dosisUdd('1 tablet'), 1);
  assert.equal(rules.dosisUdd('½ tab'), 0.5);
  assert.equal(rules.dosisUdd('0,5 vial'), 0.5);
  assert.equal(rules.dosisUdd('1/2'), 0.5);
  assert.equal(rules.dosisUdd('500 mg'), null);
  assert.equal(rules.dosisUdd('sesuai advis'), 1);
});

test('Tall-man: hanya beda kapitalisasi, boleh bagian awal nama yang berakhir di batas kata', () => {
  assert.equal(rules.tallmanCocok('hidrOKSIzin', 'Hidroksizin'), true);
  assert.equal(rules.tallmanCocok('hidrOKSIzin', 'Hidroksizin HCl 25 mg'), true);
  assert.equal(rules.tallmanCocok('paraC', 'Paracetamol'), false, 'potongan di tengah kata ditolak');
  assert.equal(rules.tallmanCocok('hidrALAzin', 'Hidroksizin'), false);
  assert.equal(rules.tallmanCocok('', 'Hidroksizin'), false);
});

test('Formularium: non-formularium, restriksi layanan/spesialis/ICD/indikasi/jumlah, formularium ketat', () => {
  const barang = { nama: 'Meropenem', jenis: 'OBAT' };
  const ctx = { jenisKunjungan: 'RJ', spesialisasi: 'Penyakit Dalam', profesi: 'DOKTER_SPESIALIS', icd: ['J18.9'], ketat: false };
  assert.deepEqual(kes.evaluasiFormularium({ barang, form: null, item: { qty: 1 }, ctx }), []);
  assert.equal(kes.evaluasiFormularium({ barang, form: null, item: { qty: 1 }, ctx: { ...ctx, ketat: true } })[0].blokir, true);
  assert.match(kes.evaluasiFormularium({ barang, form: { status: 'NON_FORMULARIUM' }, item: { qty: 1 }, ctx })[0].pesan, /NON-formularium/);
  const form = { status: 'RESTRIKSI', hanya_layanan: ['RI', 'IGD'], restriksi_spesialis: ['Penyakit Dalam'], restriksi_icd: ['A41', 'J18'], restriksi_indikasi: 'Sepsis', maks_qty_resep: 10, maks_hari: 7 };
  const p = kes.evaluasiFormularium({ barang, form, item: { qty: 12 }, ctx });
  const pesan = p.map((x) => x.pesan).join(' | ');
  assert.match(pesan, /hanya untuk layanan RI\/IGD/);
  assert.match(pesan, /tuliskan indikasi/);
  assert.match(pesan, /melebihi batas/);
  assert.doesNotMatch(pesan, /hanya boleh diresepkan oleh dokter/, 'spesialis cocok');
  assert.doesNotMatch(pesan, /ICD-10/, 'J18.9 memenuhi awalan J18');
  assert.ok(p.some((x) => x.level === 'INFO' && /maksimal 7 hari/.test(x.pesan)));
  // Rawat inap, indikasi ditulis, jumlah sesuai, dokter umum → hanya pelanggaran spesialis.
  const q = kes.evaluasiFormularium({ barang, form, item: { qty: 5, indikasi: 'Sepsis' }, ctx: { ...ctx, jenisKunjungan: 'RI', spesialisasi: null } }).filter((x) => x.blokir);
  assert.equal(q.length, 1);
  assert.match(q[0].pesan, /dokter Penyakit Dalam/);
  // Alkes tidak dievaluasi formularium.
  assert.deepEqual(kes.evaluasiFormularium({ barang: { nama: 'Spuit', jenis: 'ALKES' }, form: { status: 'NON_FORMULARIUM' }, item: { qty: 1 }, ctx }), []);
});

test('PPRA: wajib persetujuan (Reserve; Watch bila kebijakan) & status persetujuan', () => {
  assert.equal(kes.wajibPpra('RESERVE', {}), true);
  assert.equal(kes.wajibPpra('WATCH', { ppra_watch_wajib_setuju: false }), false);
  assert.equal(kes.wajibPpra('WATCH', { ppra_watch_wajib_setuju: true }), true);
  assert.equal(kes.wajibPpra('ACCESS', { ppra_watch_wajib_setuju: true }), false);
  const sekarang = new Date('2026-11-17T10:00:00');
  const ev = (rows, o = {}) => kes.evaluasiPpra(rows, { sekarang, ...o });
  assert.deepEqual(ev([]), { status: 'PERLU', permintaan_id: undefined, ditolak: false });
  assert.equal(ev([{ id: 1, status: 'DISETUJUI', darurat: 0, berlaku_sampai: '2026-11-20 10:00:00', created_at: '2026-11-15 08:00:00' }]).status, 'DISETUJUI');
  assert.equal(ev([{ id: 1, status: 'DISETUJUI', darurat: 0, berlaku_sampai: '2026-11-16 10:00:00', created_at: '2026-11-10 08:00:00' }]).status, 'PERLU', 'persetujuan kedaluwarsa');
  const darurat = { id: 2, status: 'MENUNGGU', darurat: 1, berlaku_sampai: null, created_at: '2026-11-17 02:00:00' };
  assert.deepEqual(ev([darurat]), { status: 'DARURAT', permintaan_id: 2 });
  assert.equal(ev([darurat], { darurat: false }).status, 'PERLU', 'kebijakan darurat dimatikan');
  assert.equal(ev([{ ...darurat, created_at: '2026-11-16 08:00:00' }]).status, 'PERLU', 'darurat > 24 jam');
  assert.deepEqual(ev([{ id: 3, status: 'DITOLAK', darurat: 0, berlaku_sampai: null, created_at: '2026-11-16 08:00:00' }]), { status: 'PERLU', permintaan_id: undefined, ditolak: true });
});

// =============================================================================
// E2E
// =============================================================================
const RUN = `UJIFK${Date.now().toString().slice(-7)}`;
const ids = {};
let server;
let base;
const cookies = {};

const tokenUntuk = (u) => `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;

async function setup() {
  const { createApp } = await import('../src/app.js');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookies.admin = tokenUntuk(admin);
  // Pengguna Tim PPRA (pemutus) — pemisahan tugas dari admin (pengaju).
  const peran = await queryOne("SELECT id FROM peran WHERE kode = 'TIM_PPRA'");
  assert.ok(peran, 'peran TIM_PPRA (migrasi 654) ada');
  ids.userPpra = (await query("INSERT INTO pengguna (username, nama, password_hash, peran_id, aktif) VALUES (?, 'UJIFK Tim PPRA', 'x', ?, 1)", [RUN.toLowerCase(), peran.id])).insertId;
  cookies.ppra = tokenUntuk(await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [ids.userPpra]));

  const unit = await queryOne("SELECT id FROM unit WHERE jenis = 'RAWAT_INAP' AND aktif = 1 ORDER BY id LIMIT 1");
  const pj = await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'");
  ids.pasien = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, 'UJIFK Pasien', 'L', '1980-01-01')", [RUN.slice(-10)])).insertId;
  ids.pasienLain = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, 'UJIFK Pasien Lain', 'P', '1990-01-01')", [`L${RUN.slice(-9)}`])).insertId;
  const kj = (pasienId, no) =>
    query("INSERT INTO kunjungan (no_registrasi, pasien_id, unit_id, penjamin_id, jenis, status, waktu_daftar, waktu_mulai) VALUES (?, ?, ?, ?, 'RI', 'DILAYANI', NOW(), NOW())", [no, pasienId, unit.id, pj.id]);
  ids.kunjungan = (await kj(ids.pasien, `${RUN}-1`)).insertId;
  ids.kunjunganLain = (await kj(ids.pasienLain, `${RUN}-2`)).insertId;
  ids.obat = (await query(
    "INSERT INTO barang (kode, nama, nama_generik, jenis, bentuk, kekuatan, satuan, golongan, harga_jual, aktif) VALUES (?, 'UJIFK Meropenem', 'Meropenem', 'OBAT', 'Injeksi', '1 g', 'Vial', 'KERAS', 100000, 1)",
    [RUN],
  )).insertId;

  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}

async function api(siapa, method, path, body) {
  const r = await fetch(`${base}${path}`, { method, headers: { Cookie: cookies[siapa], 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json() };
}
async function ok(siapa, method, path, body) {
  const r = await api(siapa, method, path, body);
  assert.ok(r.status < 300, `${method} ${path} → ${r.status} ${JSON.stringify(r.json?.error ?? r.json)}`);
  return r.json.data;
}

test('E2E formularium & PPRA: 409 PPRA → darurat → resep lolos → pemisahan tugas → disetujui → Gyssens & laporan', opts, async () => {
  await setup();
  const obat = await ok('admin', 'PATCH', `/farmasi-klinis/obat/${ids.obat}`, { atc_kode: 'j01dh02', aware: 'RESERVE', ddd_nilai: 3, ddd_satuan: 'g', ddd_rute: 'P', kandungan_ddd: 1, high_alert: true });
  assert.equal(obat.atc_kode, 'J01DH02');
  assert.equal(obat.aware, 'RESERVE');
  assert.equal((await api('admin', 'PATCH', `/farmasi-klinis/obat/${ids.obat}`, { nama_tallman: 'ujifk m' })).status, 422, 'tall-man terpotong di tengah kata ditolak');
  const form = await ok('admin', 'PUT', `/farmasi-klinis/formularium/${ids.obat}`, { status: 'RESTRIKSI', restriksi_indikasi: 'Infeksi bakteri MDR', hanya_layanan: ['RI'] });
  assert.equal(form.status, 'RESTRIKSI');
  assert.deepEqual(form.hanya_layanan, ['RI']);

  // Pemeriksaan resep: indikasi wajib (blokir) + PPRA PERLU.
  const cek = await ok('admin', 'POST', '/cdss/cek-resep', { kunjungan_id: ids.kunjungan, items: [{ barang_id: ids.obat, qty: 3, signa: '3x1' }] });
  assert.ok(cek.peringatan.some((p) => p.jenis === 'FORMULARIUM' && p.blokir && /indikasi/.test(p.pesan)));
  assert.deepEqual(cek.ppra.map((p) => p.status), ['PERLU']);

  const item = { barang_id: ids.obat, qty: 3, signa: '3x1', rute: 'IV', indikasi: 'Sepsis MDR' };
  const tolak = await api('admin', 'POST', '/farmasi/resep', { kunjungan_id: ids.kunjungan, items: [item] });
  assert.equal(tolak.status, 409);
  assert.equal(tolak.json.error.code, 'PPRA');
  assert.equal(tolak.json.error.details.ppra[0].barang_id, ids.obat);

  // Definitif tanpa hasil kultur → 422; darurat → MENUNGGU.
  const dasar = { kunjungan_id: ids.kunjungan, barang_id: ids.obat, diagnosis_infeksi: 'Sepsis', icd10_kode: 'a41.9', kultur: 'SUDAH_DIAMBIL', dosis: '1 g / 8 jam', rute: 'IV', durasi_hari: 7, alasan: 'Syok sepsis, riwayat ESBL' };
  assert.equal((await api('admin', 'POST', '/farmasi-klinis/ppra/permintaan', { ...dasar, jenis_terapi: 'DEFINITIF' })).status, 422);
  const pm = await ok('admin', 'POST', '/farmasi-klinis/ppra/permintaan', { ...dasar, jenis_terapi: 'EMPIRIS', darurat: true });
  ids.permintaan = pm.id;
  assert.equal(pm.status, 'MENUNGGU');
  assert.equal(pm.icd10_kode, 'A41.9');
  assert.equal((await api('admin', 'POST', '/farmasi-klinis/ppra/permintaan', { ...dasar, jenis_terapi: 'EMPIRIS' })).status, 409, 'permintaan ganda yang masih menunggu ditolak');

  // Darurat → resep lolos dan item tertaut ke permintaan.
  const resep = await ok('admin', 'POST', '/farmasi/resep', { kunjungan_id: ids.kunjungan, items: [item] });
  ids.resep = resep.id;
  assert.ok(resep.cdss.some((p) => p.jenis === 'PPRA' && /darurat/.test(p.pesan)));
  const ri = await queryOne('SELECT ppra_permintaan_id, indikasi FROM resep_item WHERE resep_id = ?', [resep.id]);
  assert.equal(ri.ppra_permintaan_id, pm.id);
  assert.equal(ri.indikasi, 'Sepsis MDR');

  // Pemisahan tugas: admin (pengaju) tidak boleh memutuskan sendiri.
  const sendiri = await api('admin', 'POST', `/farmasi-klinis/ppra/permintaan/${pm.id}/putuskan`, { setuju: true });
  assert.equal(sendiri.status, 403);
  assert.equal((await api('ppra', 'POST', `/farmasi-klinis/ppra/permintaan/${pm.id}/putuskan`, { setuju: false })).status, 422, 'penolakan wajib beralasan');
  const setuju = await ok('ppra', 'POST', `/farmasi-klinis/ppra/permintaan/${pm.id}/putuskan`, { setuju: true, catatan: 'Setuju, de-eskalasi setelah kultur', durasi_hari: 5 });
  assert.equal(setuju.status, 'DISETUJUI');
  assert.equal(setuju.durasi_hari, 5);
  assert.ok(setuju.berlaku_sampai > formatDateTime());
  assert.equal(setuju.resep_id, resep.id);
  const cek2 = await ok('admin', 'POST', '/cdss/cek-resep', { kunjungan_id: ids.kunjungan, items: [item] });
  assert.deepEqual(cek2.ppra.map((p) => p.status), ['DISETUJUI']);
  assert.equal((await api('ppra', 'POST', `/farmasi-klinis/ppra/permintaan/${pm.id}/batal`, { alasan: 'x' })).status, 403, 'Tim PPRA tanpa ppra.ajukan/kelola tidak bisa membatalkan');

  // Evaluasi Gyssens & laporan.
  const ev = await ok('ppra', 'POST', '/farmasi-klinis/ppra/evaluasi', { kunjungan_id: ids.kunjungan, barang_id: ids.obat, permintaan_id: pm.id, kategori: '0', tanggal: formatDate() });
  assert.equal(ev.kategori, '0');
  const kunj = await ok('admin', 'GET', `/farmasi-klinis/ppra/kunjungan/${ids.kunjungan}`);
  assert.equal(kunj.permintaan.length, 1);
  assert.equal(kunj.evaluasi.length, 1);
  const lap = await ok('ppra', 'GET', `/farmasi-klinis/ppra/laporan?dari=${formatDate()}&sampai=${formatDate()}`);
  assert.ok(lap.permintaan.DISETUJUI >= 1);
  assert.ok(lap.gyssens.per_kategori['0'] >= 1);
});

test('E2E MESO: PATCH parsial tidak menurunkan "serius"; kunjungan pasien lain ditolak; final wajib Naranjo', opts, async () => {
  const m = await ok('admin', 'POST', '/farmasi-klinis/meso', {
    pasien_id: ids.pasien,
    kunjungan_id: ids.kunjungan,
    manifestasi: 'UJIFK ruam',
    tanggal_mula: formatDate(),
    serius: true,
    kriteria_serius: ['RAWAT_INAP'],
    obat: [{ barang_id: ids.obat, nama: 'UJIFK Meropenem', dicurigai: true }],
  });
  ids.meso = m.id;
  assert.equal(m.status, 'DRAF');
  const u = await ok('admin', 'PATCH', `/farmasi-klinis/meso/${m.id}`, { data_lab: 'Eosinofil 9%' });
  assert.equal(u.serius, 1, 'PATCH tanpa "serius" tidak boleh mengubahnya menjadi tidak serius');
  assert.deepEqual(u.kriteria_serius, ['RAWAT_INAP']);
  const lain = await api('admin', 'PATCH', `/farmasi-klinis/meso/${m.id}`, { kunjungan_id: ids.kunjunganLain });
  assert.equal(lain.status, 422);
  assert.ok(lain.json.error.details.kunjungan_id);
  assert.equal((await api('admin', 'POST', `/farmasi-klinis/meso/${m.id}/final`, {})).status, 422, 'final tanpa Naranjo');
  const n = await ok('admin', 'PATCH', `/farmasi-klinis/meso/${m.id}`, { naranjo: ['YA', 'YA', 'YA', 'TIDAK_TAHU', 'TIDAK', null, null, null, 'TIDAK', 'YA'] });
  assert.equal(n.naranjo_skor, 7);
  assert.equal(n.naranjo_kategori, 'KEMUNGKINAN_BESAR');
  const f = await ok('admin', 'POST', `/farmasi-klinis/meso/${m.id}/final`, { catat_alergi: true, keparahan: 'SEDANG' });
  assert.equal(f.status, 'FINAL');
  assert.equal(f.alergi_dibuat, 1);
  ids.alergi = f.alergi_id;
  const d = await ok('admin', 'POST', `/farmasi-klinis/meso/${m.id}/dilaporkan`, { bpom_referensi: 'UJI-EMESO-1' });
  assert.equal(d.status, 'DILAPORKAN');
  assert.equal((await api('admin', 'POST', `/farmasi-klinis/meso/${m.id}/batal`, { alasan: 'uji batal' })).status, 409);
});

test('E2E PTO: catatan ber-DRP wajib rekomendasi, tidak bisa dikosongkan saat diubah', opts, async () => {
  assert.equal((await api('admin', 'POST', `/farmasi-klinis/pto/kunjungan/${ids.kunjungan}`, { drp: [{ masalah: 'P2.1' }] })).status, 422);
  const c = await ok('admin', 'POST', `/farmasi-klinis/pto/kunjungan/${ids.kunjungan}`, { jenis: 'VISITE', drp: [{ masalah: 'P2.1', penyebab: 'C1', obat: 'UJIFK Meropenem' }], rekomendasi: 'Hentikan, ganti alternatif', tindak_lanjut: 'MENUNGGU' });
  ids.pto = c.id;
  const kosong = await api('admin', 'PATCH', `/farmasi-klinis/pto/${c.id}`, { rekomendasi: '' });
  assert.equal(kosong.status, 422);
  assert.ok(kosong.json.error.details.rekomendasi);
  const u = await ok('admin', 'PATCH', `/farmasi-klinis/pto/${c.id}`, { tindak_lanjut: 'DITERIMA' });
  assert.equal(u.tindak_lanjut, 'DITERIMA');
  await ok('admin', 'DELETE', `/farmasi-klinis/pto/${c.id}`, { alasan: 'Uji' });
  const k = await ok('admin', 'GET', `/farmasi-klinis/pto/kunjungan/${ids.kunjungan}`);
  assert.equal(k.catatan.length, 0);
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  if (dbOk && ids.pasien) {
    const del = (sql, p) => query(sql, p).catch(() => {});
    await del('DELETE FROM pto_catatan WHERE kunjungan_id IN (?, ?)', [ids.kunjungan, ids.kunjunganLain]);
    await del('DELETE FROM meso_laporan WHERE pasien_id IN (?, ?)', [ids.pasien, ids.pasienLain]);
    await del('DELETE FROM pasien_alergi WHERE pasien_id IN (?, ?)', [ids.pasien, ids.pasienLain]);
    await del('DELETE FROM ppra_evaluasi WHERE kunjungan_id = ?', [ids.kunjungan]);
    if (ids.resep) {
      await del('DELETE FROM cdss_override WHERE resep_id = ?', [ids.resep]);
      await del("DELETE ti FROM tagihan_item ti JOIN resep_item ri ON ri.id = ti.ref_id AND ti.ref_tipe = 'resep_item' WHERE ri.resep_id = ?", [ids.resep]);
    }
    await del('UPDATE ppra_permintaan SET resep_id = NULL WHERE kunjungan_id = ?', [ids.kunjungan]);
    await del('DELETE ri FROM resep_item ri JOIN resep r ON r.id = ri.resep_id WHERE r.kunjungan_id = ?', [ids.kunjungan]);
    await del('DELETE FROM resep WHERE kunjungan_id = ?', [ids.kunjungan]);
    await del('DELETE FROM ppra_permintaan WHERE kunjungan_id = ?', [ids.kunjungan]);
    await del('DELETE FROM tagihan WHERE kunjungan_id IN (?, ?)', [ids.kunjungan, ids.kunjunganLain]);
    await del('DELETE FROM kunjungan WHERE id IN (?, ?)', [ids.kunjungan, ids.kunjunganLain]);
    await del('DELETE FROM formularium_rs WHERE barang_id = ?', [ids.obat]);
    await del('DELETE FROM barang WHERE id = ?', [ids.obat]);
    await del('DELETE FROM pasien WHERE id IN (?, ?)', [ids.pasien, ids.pasienLain]);
    await del('DELETE FROM pengguna WHERE id = ?', [ids.userPpra]);
  }
  kes.invalidateKebijakan();
  await pool.end();
});
