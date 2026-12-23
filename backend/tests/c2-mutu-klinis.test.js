/**
 * Uji PAKET C2 — indikator luaran & audit klinis + OPPE (N2-18), PPRA format SIRS RL 3.19.x + line list
 * AMR (N1-11), dosis radiasi & DRL (N1-12), klasifikasi RS (N2-19), penelitian & pendidikan klinik (N2-23).
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/c2-mutu-klinis.test.js
 * Dilewati bila DB tidak terjangkau / DB_PORT=3306 / tabel migrasi 705–709 belum ada.
 * Data klinis uji memakai periode Mei 2018 (tidak bertabrakan dengan data demo) dan dihapus di akhir.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { deduplikasi, diagnosisEmpiris, kategoriSpesimen, klasifikasiMdro, kombinasiPrioritas, periodePpra, sumberInfeksi } from '../src/modules/farmasi-klinis/ppra-sirs.rules.js';
import { bandingkanDrl, konversi, ringkasKejadian, statistik } from '../src/modules/penunjang/dosis-radiasi.rules.js';
import { klasifikasiSchema, kodeTarifTurunan, peringatanKlasifikasi, ringkasKompetensi } from '../src/modules/pengaturan/klasifikasi.rules.js';

process.env.NODE_ENV = 'test';
const { query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { rekomendasiOtomatis, statusIndikator, tambahHari } = await import('../src/modules/mutu/luaran.service.js');

let dbOk = Number(env.DB_PORT) !== 3306;
let ref = {};
if (dbOk) {
  try {
    await pingDatabase();
    for (const t of ['oppe_penilaian', 'audit_klinis', 'ppra_kepatuhan_empiris', 'radiasi_dosis', 'penelitian', 'didik_logbook']) await queryOne(`SELECT 1 FROM ${t} LIMIT 1`);
    ref.ri = await queryOne("SELECT id FROM unit WHERE jenis = 'RAWAT_INAP' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1");
    ref.ok = await queryOne("SELECT id FROM unit WHERE jenis = 'OK' AND deleted_at IS NULL ORDER BY id LIMIT 1");
    ref.mikro = await queryOne("SELECT id FROM unit WHERE jenis IN ('MIKRO','LAB') AND deleted_at IS NULL ORDER BY jenis = 'MIKRO' DESC, id LIMIT 1");
    ref.rad = await queryOne("SELECT id FROM unit WHERE jenis = 'RADIOLOGI' AND deleted_at IS NULL ORDER BY id LIMIT 1");
    ref.depo = await queryOne("SELECT id FROM unit WHERE jenis = 'FARMASI' AND deleted_at IS NULL ORDER BY id LIMIT 1");
    ref.penjamin = await queryOne('SELECT id FROM penjamin WHERE aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1');
    ref.mem = await queryOne("SELECT id FROM antibiotik WHERE kode = 'MEM'");
    ref.icd = await queryOne("SELECT kode FROM icd10 WHERE kode = 'J18.9'");
    if (Object.values(ref).some((v) => !v)) dbOk = false;
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 705–709 tidak tersedia' };

const T = Date.now().toString(36).slice(-6).toUpperCase();
const ids = { peran: [], pengguna: [], nakes: [], pasien: [], kunjungan: [], barang: [], layanan: [], order: [], resep: [], jadwal: [], ppi: [], audit: [], oppe: [], drl: [], pnl: [], inst: [], peserta: [] };
const cookies = {};
const userId = {};
let server;
let base;
let siap = null;
let klasifikasiAsli;

async function buatNakes(nama, profesi = 'DOKTER') {
  const r = await query('INSERT INTO nakes (kode, nama, profesi, aktif) VALUES (?, ?, ?, 1)', [`C2${nama}${T}`.slice(0, 20), `Uji C2 ${nama} ${T}`, profesi]);
  ids.nakes.push(r.insertId);
  return r.insertId;
}
async function buatPengguna(nama, izin, nakesId = null) {
  const pr = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, ?)', [`UJC2_${nama.toUpperCase()}_${T}`, `Uji C2 ${nama} ${T}`, JSON.stringify(izin)]);
  ids.peran.push(pr.insertId);
  const r = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id, nakes_id) VALUES (?, ?, 'x', ?, ?)", [`ujc2.${nama}.${T}`.toLowerCase(), `Uji C2 ${nama}`, pr.insertId, nakesId]);
  ids.pengguna.push(r.insertId);
  userId[nama] = r.insertId;
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [r.insertId]);
  cookies[nama] = `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
  return r.insertId;
}
async function call(siapa, method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { 'X-Requested-With': 'simrs', Cookie: cookies[siapa], ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const teks = await res.text();
  let json = null;
  try {
    json = JSON.parse(teks);
  } catch {
    /* CSV */
  }
  return { status: res.status, json, teks };
}
async function pasienBaru(nama, lahir = '1980-01-01') {
  const r = await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, 'L', ?)", [`C2${nama}${T}`.slice(0, 12), `PASIEN C2 ${nama} ${T}`, lahir]);
  ids.pasien.push(r.insertId);
  return r.insertId;
}
async function kunjunganRi(pasienId, dokterId, masuk, keluar, extra = {}) {
  const r = await query(
    `INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status, waktu_daftar, waktu_mulai, waktu_selesai, cara_pulang, keadaan_pulang)
     VALUES (?, ?, ?, ?, ?, ?, 'SELESAI', ?, ?, ?, ?, ?)`,
    [`C2-${T}-${ids.kunjungan.length}`, pasienId, extra.jenis ?? 'RI', ref.ri.id, dokterId, ref.penjamin.id, masuk, masuk, keluar, extra.cara ?? 'ATAS_PERSETUJUAN', extra.keadaan ?? 'MEMBAIK'],
  );
  ids.kunjungan.push(r.insertId);
  return r.insertId;
}

const D = {}; // id data klinis uji
function persiapan() {
  siap ??= (async () => {
    const { createApp } = await import('../src/app.js');
    const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
    cookies.sa = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
    userId.sa = admin.id;
    D.dokter = await buatNakes('DPJP');
    D.sejawat = await buatNakes('SEJAWAT');
    D.perawat = await buatNakes('PRWT', 'PERAWAT');
    D.supervisor = await buatNakes('SUP');
    D.sup2 = await buatNakes('SUP2');
    await buatPengguna('komite', ['oppe.lihat', 'oppe.kelola', 'oppe.nilai_sejawat', 'audit_klinis.lihat', 'audit_klinis.isi', 'audit_klinis.kelola', 'mutu.lihat']);
    await buatPengguna('dpjp', ['oppe.diri', 'oppe.nilai_sejawat'], D.dokter);
    await buatPengguna('sejawat', ['oppe.diri', 'oppe.nilai_sejawat'], D.sejawat);
    await buatPengguna('auditor', ['audit_klinis.isi']);
    await buatPengguna('ppra', ['ppra.lihat', 'ppra.evaluasi', 'ppra_sirs.lihat', 'ppra_sirs.ekspor']);
    await buatPengguna('pelapor', ['pelaporan.lihat']);
    await buatPengguna('radiografer', ['dosis_radiasi.lihat', 'dosis_radiasi.catat']);
    await buatPengguna('ppr', ['dosis_radiasi.lihat', 'dosis_radiasi.kelola']);
    await buatPengguna('gateway', ['dosis_radiasi.impor']);
    await buatPengguna('peneliti', ['penelitian.ajukan', 'penelitian.akses_data']);
    await buatPengguna('peneliti2', ['penelitian.ajukan', 'penelitian.akses_data']);
    await buatPengguna('direktur', ['penelitian.lihat', 'penelitian.setujui']);
    await buatPengguna('unitpnl', ['penelitian.kelola']);
    await buatPengguna('diklat', ['pendidikan.lihat', 'pendidikan.kelola']);
    await buatPengguna('peserta', ['pendidikan.logbook', 'rme.lihat']);
    await buatPengguna('supervisor', ['pendidikan.verifikasi'], D.supervisor);
    await buatPengguna('sup2', ['pendidikan.verifikasi'], D.sup2);
    await buatPengguna('tanpa', ['dashboard.lihat']);

    // ---- Data klinis Mei 2018 ------------------------------------------------------------
    D.p1 = await pasienBaru('A');
    D.p2 = await pasienBaru('B');
    D.p3 = await pasienBaru('C', '2010-06-01'); // anak
    D.k1 = await kunjunganRi(D.p1, D.dokter, '2018-05-05 08:00:00', '2018-05-10 10:00:00');
    D.k2 = await kunjunganRi(D.p1, D.dokter, '2018-05-20 08:00:00', '2018-05-25 10:00:00'); // readmisi ≤ 30 hari dari k1
    D.k3 = await kunjunganRi(D.p2, D.dokter, '2018-05-03 08:00:00', '2018-05-08 10:00:00', { cara: 'MENINGGAL', keadaan: 'MENINGGAL_LEBIH_48' });
    D.k4 = await kunjunganRi(D.p3, D.sejawat, '2018-05-06 08:00:00', '2018-05-09 10:00:00');
    D.krj = await kunjunganRi(D.p1, D.dokter, '2018-05-28 08:00:00', '2018-05-28 10:00:00', { jenis: 'RJ' });
    await query("INSERT INTO diagnosa (kunjungan_id, icd10_kode, tipe, kasus, created_at) VALUES (?, 'J18.9', 'PRIMER', 'BARU', '2018-05-10 12:00:00'), (?, 'N39.0', 'KOMPLIKASI', 'BARU', '2018-05-10 12:00:00')", [D.k1, D.k1]);
    await query("INSERT INTO diagnosa (kunjungan_id, icd10_kode, tipe, kasus, created_at) VALUES (?, 'J18.9', 'PRIMER', 'BARU', '2018-05-09 12:00:00')", [D.k4]);
    const b = await query("INSERT INTO barang (kode, nama, nama_generik, jenis, satuan, aware, atc_kode) VALUES (?, ?, 'Seftriakson', 'OBAT', 'vial', 'WATCH', 'J01DD04')", [`C2AB${T}`, `Seftriakson uji ${T}`]);
    ids.barang.push(b.insertId);
    D.ab = b.insertId;
    for (const kid of [D.k1, D.k4]) {
      const r = await query("INSERT INTO resep (no_resep, kunjungan_id, pasien_id, dokter_id, depo_id, jenis, status, waktu_resep, waktu_serah) VALUES (?, ?, ?, ?, ?, 'RAWAT_INAP', 'DISERAHKAN', '2018-05-06 09:00:00', '2018-05-06 10:00:00')", [`C2R${T}${kid}`, kid, kid === D.k1 ? D.p1 : D.p3, D.dokter, ref.depo.id]);
      ids.resep.push(r.insertId);
      await query("INSERT INTO resep_item (resep_id, barang_id, qty, qty_diberikan, signa, rute) VALUES (?, ?, 2, 2, '1x2 g', 'IV')", [r.insertId, D.ab]);
    }
    // CPPT perawat pada pasien DPJP: satu diverifikasi ≤ 24 jam, satu tidak.
    await query("INSERT INTO cppt (kunjungan_id, waktu, profesi, penulis_id, subjective, is_verified, verified_by, verified_at) VALUES (?, '2018-05-06 08:00:00', 'Perawat', ?, 'uji', 1, ?, '2018-05-06 20:00:00'), (?, '2018-05-07 08:00:00', 'Perawat', ?, 'uji', 0, NULL, NULL)", [D.k1, D.perawat, D.dokter, D.k1, D.perawat]);
    const jo = await query("INSERT INTO jadwal_operasi (kodebooking, kunjungan_id, pasien_id, tanggal_operasi, ruang_ok, jenis_tindakan, dokter_operator_id, status, selesai_at) VALUES (?, ?, ?, '2018-05-06', ?, 'Operasi uji', ?, 'SELESAI', '2018-05-06 12:00:00')", [`C2OK${T}`, D.k1, D.p1, ref.ok.id, D.dokter]);
    ids.jadwal.push(jo.insertId);
    const ppi = await query("INSERT INTO ppi_kejadian (tanggal, unit_id, jenis, pasien_id, kunjungan_id) VALUES ('2018-05-15', ?, 'IDO', ?, ?)", [ref.ri.id, D.p1, D.k1]);
    ids.ppi.push(ppi.insertId);
    // Mikro: 2 spesimen darah K. pneumoniae (duplikat) + 1 urin negatif.
    const lm = await query("INSERT INTO layanan (kode, nama, kategori) VALUES (?, 'Kultur uji C2', 'MIKRO')", [`C2MK${T}`]);
    ids.layanan.push(lm.insertId);
    D.isolat = [];
    for (const [i, spes, tumbuh] of [[1, 'Darah', true], [2, 'Darah', true], [3, 'Urin', false]]) {
      const o = await query("INSERT INTO order_penunjang (no_order, kunjungan_id, jenis, unit_tujuan_id, status, waktu_order, waktu_sampel, waktu_selesai) VALUES (?, ?, 'MIKRO', ?, 'SELESAI', ?, ?, ?)", [
        `C2MI${T}${i}`, D.k1, ref.mikro.id, `2018-05-05 1${i}:00:00`, `2018-05-05 1${i}:00:00`, `2018-05-06 1${i}:00:00`, // < 48 jam sejak masuk → sumber komunitas
      ]);
      ids.order.push(o.insertId);
      const it = await query('INSERT INTO order_penunjang_item (order_id, layanan_id, tarif, status) VALUES (?, ?, 0, ?)', [o.insertId, lm.insertId, 'SELESAI']);
      const hm = await query('INSERT INTO hasil_mikro (order_item_id, spesimen, hasil_kultur) VALUES (?, ?, ?)', [it.insertId, spes, tumbuh ? 'TUMBUH' : 'TIDAK_TUMBUH']);
      if (tumbuh) {
        const is = await query("INSERT INTO mikro_isolat (hasil_mikro_id, organisme, is_esbl, is_mdro) VALUES (?, 'Klebsiella pneumoniae', 1, 0)", [hm.insertId]);
        await query("INSERT INTO mikro_sensitivitas (isolat_id, antibiotik_id, interpretasi, mic) VALUES (?, ?, 'R', '>8')", [is.insertId, ref.mem.id]);
        D.isolat.push(is.insertId);
      }
    }
    // Radiologi
    const lr = await query("INSERT INTO layanan (kode, nama, kategori, dicom_modalitas) VALUES (?, 'CT kepala uji C2', 'RADIOLOGI', 'CT')", [`C2CT${T}`]);
    ids.layanan.push(lr.insertId);
    D.layananCt = lr.insertId;
    D.noRad = `C2RD${T}`;
    const orad = await query("INSERT INTO order_penunjang (no_order, kunjungan_id, jenis, unit_tujuan_id, status, waktu_order) VALUES (?, ?, 'RADIOLOGI', ?, 'DIPROSES', '2018-05-07 09:00:00')", [D.noRad, D.k1, ref.rad.id]);
    ids.order.push(orad.insertId);
    D.acsn = `C2${T}A`.slice(0, 16);
    D.itemRad = (await query("INSERT INTO order_penunjang_item (order_id, layanan_id, tarif, acsn) VALUES (?, ?, 0, ?)", [orad.insertId, lr.insertId, D.acsn])).insertId;

    klasifikasiAsli = await queryOne("SELECT nilai FROM pengaturan WHERE kunci = 'klasifikasi_rs'");
    server = createApp().listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
  })();
  return siap;
}

// ============================================================================ ATURAN MURNI
test('Aturan PPRA/AMR: spesimen, patogen prioritas, MDRO, dedup, sumber infeksi, periode, dx empiris', () => {
  assert.equal(kategoriSpesimen('Darah (2 set)'), 'DAR');
  assert.equal(kategoriSpesimen('Cairan serebrospinal'), 'CSF');
  assert.equal(kategoriSpesimen('Urin porsi tengah'), 'URI');
  assert.equal(kategoriSpesimen('Sputum'), 'LRT');
  assert.equal(kategoriSpesimen('Usap serviks'), 'SWB');
  assert.equal(kategoriSpesimen('Pus luka'), 'LAIN');
  assert.ok(kombinasiPrioritas('Klebsiella pneumoniae', 'URI'));
  assert.ok(!kombinasiPrioritas('Acinetobacter baumannii', 'URI'));
  assert.deepEqual(klasifikasiMdro('Klebsiella pneumoniae', { MEM: 'R' }, { esbl: true }), ['ESBL', 'CRE']);
  assert.deepEqual(klasifikasiMdro('Staphylococcus aureus', { OXA: 'R' }), ['MRSA']);
  assert.deepEqual(klasifikasiMdro('Escherichia coli', { MEM: 'S' }, { mdro: true }), ['MDRO_LAIN']);
  const rows = [
    { pasien_kode: 'A', kategori: 'DAR', organisme: 'E. coli', sumber: 'RS', tanggal: '2026-01-01' },
    { pasien_kode: 'A', kategori: 'DAR', organisme: 'E. coli', sumber: 'RS', tanggal: '2026-01-02' },
    { pasien_kode: 'A', kategori: 'DAR', organisme: 'E. coli', sumber: 'KOM', tanggal: '2026-03-01' },
    { pasien_kode: 'B', kategori: 'DAR', organisme: 'S. pneumoniae', sumber: 'KOM', tanggal: '2026-02-01' },
    { pasien_kode: 'B', kategori: 'CSF', organisme: 'S. pneumoniae', sumber: 'KOM', tanggal: '2026-02-01' },
  ];
  const d = deduplikasi(rows);
  assert.equal(d.length, 3);
  assert.ok(!d.some((r) => r.pasien_kode === 'B' && r.kategori === 'DAR'), 'darah & CSF hari sama → hanya CSF');
  assert.equal(sumberInfeksi({ jenisKunjungan: 'RI', waktuMasuk: '2026-01-01 08:00:00', waktuSpesimen: '2026-01-04 08:00:00' }), 'RS');
  assert.equal(sumberInfeksi({ jenisKunjungan: 'RI', waktuMasuk: '2026-01-01 08:00:00', waktuSpesimen: '2026-01-02 08:00:00' }), 'KOM');
  assert.deepEqual(periodePpra({ tahun: 2026, triwulan: 1 }), { dari: '2026-01-01', sampai: '2026-03-31', label: 'Triwulan I 2026' });
  assert.equal(periodePpra({ tahun: 2024, bulan: 2 }).sampai, '2024-02-29');
  assert.deepEqual(diagnosisEmpiris(['J18.9', 'A41.9', 'K35.8']), ['PNEUMONIA', 'SEPSIS']);
});

test('Aturan dosis radiasi: konversi satuan, RDSR, DRL, statistik', () => {
  assert.equal(konversi('DAP', 0.0001, 'Gy.m2'), 1);
  assert.equal(konversi('MAS', 2500, 'µAs'), 2.5);
  assert.equal(konversi('CTDIVOL', 5, 'furlong'), null);
  const r = ringkasKejadian([{ kode: '113830', nilai: 30 }, { kode: '113830', nilai: 45 }, { kode: '113838', nilai: 400 }, { kode: '113838', nilai: 500 }, { kode: '999', nilai: 1 }]);
  assert.deepEqual(r.nilai, { ctdivol_mgy: 45, dlp_mgycm: 900 });
  assert.equal(r.diabaikan.length, 1);
  const drl = [
    { id: 1, modalitas: 'CT', layanan_id: null, kelompok_usia: 'SEMUA', besaran: 'CTDIVOL', nilai: 80, aktif: 1 },
    { id: 2, modalitas: 'CT', layanan_id: 9, kelompok_usia: 'DEWASA', besaran: 'CTDIVOL', nilai: 40, aktif: 1 },
  ];
  assert.equal(bandingkanDrl({ modalitas: 'CT', layanan_id: 9, kelompok_usia: 'DEWASA', ctdivol_mgy: 45 }, drl)[0].drl_id, 2, 'DRL spesifik didahulukan');
  assert.equal(bandingkanDrl({ modalitas: 'CT', layanan_id: 8, kelompok_usia: 'DEWASA', ctdivol_mgy: 45 }, drl).length, 0);
  assert.deepEqual(statistik([1, 2, 3, 4, null]), { n: 4, rerata: 2.5, median: 2.5, p75: 3.25, min: 1, maks: 4 });
});

test('Aturan klasifikasi RS & OPPE', () => {
  const k = klasifikasiSchema.parse({ kelas_jkn: 'D_PRATAMA', penyelenggara: 'PEMERINTAH_DAERAH' });
  assert.equal(kodeTarifTurunan(k), 'DP');
  assert.equal(kodeTarifTurunan(klasifikasiSchema.parse({ kelas_jkn: 'B', kode_tarif_eklaim: 'rscm' })), 'RSCM');
  assert.equal(kodeTarifTurunan(klasifikasiSchema.parse({})), null);
  assert.ok(peringatanKlasifikasi(klasifikasiSchema.parse({ jenis_rs: 'KHUSUS', penanaman_modal: 'PMA' }), {}).some((p) => p.includes('2028-06-12')));
  assert.deepEqual(ringkasKompetensi([{ tingkat: 'UTAMA', aktif: 1 }, { tingkat: 'DASAR', aktif: 1, berlaku_sampai: '2000-01-01' }], '2026-11-17').tertinggi, 'UTAMA');
  const ind = { target: 5, ambang_kritis: 10, arah: 'TURUN', minimal_kasus: 5 };
  assert.equal(statusIndikator(ind, { nilai: 4, den: 10 }), 'BAIK');
  assert.equal(statusIndikator(ind, { nilai: 7, den: 10 }), 'PERHATIAN');
  assert.equal(statusIndikator(ind, { nilai: 12, den: 10 }), 'KRITIS');
  assert.equal(statusIndikator(ind, { nilai: 12, den: 3 }), 'DATA_KURANG');
  assert.equal(rekomendasiOtomatis(['BAIK', 'PERHATIAN', 'PERHATIAN']), 'PEMANTAUAN');
  assert.equal(rekomendasiOtomatis(['KRITIS']), 'FPPE');
  assert.equal(tambahHari('2026-12-31', 1), '2027-01-01');
});

// ============================================================================ LUARAN, AUDIT KLINIS, OPPE
const P = 'dari=2018-05-01&sampai=2018-05-31';
test('Indikator luaran per DPJP & daftar kasus', opts, async () => {
  await persiapan();
  const r = await call('komite', 'GET', `/mutu/luaran?${P}&dokter_id=${D.dokter}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const s = r.json.data.ringkasan;
  assert.equal(s.keluar, 3);
  assert.equal(s.meninggal, 1);
  assert.equal(s.readmisi_den, 2);
  assert.equal(s.readmisi, 1);
  assert.equal(s.komplikasi, 1);
  assert.equal(s.operasi, 1);
  assert.equal(s.ido, 1);
  const kasus = await call('komite', 'GET', `/mutu/luaran/kasus?jenis=READMISI&${P}&dokter_id=${D.dokter}`);
  assert.equal(kasus.status, 200);
  assert.equal(kasus.json.data.length, 1);
  assert.equal(kasus.json.data[0].kunjungan_id, D.k1);
  assert.ok(!JSON.stringify(kasus.json.data).includes('PASIEN C2'), 'nama lengkap tidak tampil');
  assert.equal((await call('komite', 'GET', `/mutu/luaran/kasus?jenis=XYZ&${P}`)).status, 422);
  assert.equal((await call('komite', 'GET', '/mutu/luaran?dari=2018-06-01&sampai=2018-05-01')).status, 422);
  assert.equal((await call('tanpa', 'GET', `/mutu/luaran?${P}`)).status, 403);
});

test('OPPE: hitung otomatis, sejawat, pemisahan tugas, final', opts, async () => {
  await persiapan();
  const r = await call('komite', 'POST', '/sdm/oppe', { nakes_id: D.dokter, periode_dari: '2018-05-01', periode_sampai: '2018-05-31' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const id = r.json.data.id;
  ids.oppe.push(id);
  const m = r.json.data.data_otomatis.metrik;
  assert.deepEqual([m.MORTALITAS.num, m.MORTALITAS.den], [1, 3]);
  assert.deepEqual([m.VERIF_CPPT.num, m.VERIF_CPPT.den], [1, 2]);
  assert.deepEqual([m.AB_PASIEN.num, m.AB_PASIEN.den], [1, 3]);
  assert.equal(m.VOL_RJ.num, 1);
  assert.equal((await call('komite', 'POST', '/sdm/oppe', { nakes_id: D.dokter, periode_dari: '2018-05-01', periode_sampai: '2018-05-31' })).status, 409);
  assert.equal((await call('komite', 'POST', '/sdm/oppe', { nakes_id: D.dokter, periode_dari: '2018-06-01', periode_sampai: '2018-05-01' })).status, 422);
  // Dokter ybs. melihat miliknya, tidak boleh menilai diri sendiri; sejawat boleh menilai.
  assert.equal((await call('dpjp', 'GET', `/sdm/oppe/${id}`)).status, 200);
  const aspek = { PENGETAHUAN: 4, KETERAMPILAN: 4, KOMUNIKASI: 5, PROFESIONALISME: 4, KERJA_SAMA: 3, ETIKA: 5 };
  assert.equal((await call('dpjp', 'POST', `/sdm/oppe/${id}/sejawat`, { aspek })).status, 403);
  assert.equal((await call('sejawat', 'POST', `/sdm/oppe/${id}/sejawat`, { aspek: { ...aspek, ETIKA: 9 } })).status, 422);
  assert.equal((await call('sejawat', 'POST', `/sdm/oppe/${id}/sejawat`, { aspek })).status, 200);
  const det = await call('dpjp', 'GET', `/sdm/oppe/${id}`);
  assert.equal(det.json.data.sejawat.jumlah, 1);
  assert.equal(det.json.data.sejawat_daftar[0].penilai_nama, 'Sejawat', 'identitas penilai tersamar bagi dokter ybs.');
  assert.equal((await call('tanpa', 'GET', `/sdm/oppe/${id}`)).status, 403);
  assert.equal((await call('komite', 'POST', `/sdm/oppe/${id}/final`, { rekomendasi: 'LANJUT', catatan_komite: 'Rapat komite medik' })).status, 409);
  assert.equal((await call('komite', 'POST', `/sdm/oppe/${id}/reviu`)).status, 200);
  const auto = det.json.data.rekomendasi_auto_kini;
  const beda = auto === 'FPPE' ? 'LANJUT' : 'FPPE';
  assert.equal((await call('komite', 'POST', `/sdm/oppe/${id}/final`, { rekomendasi: beda, catatan_komite: 'Rapat komite medik 1' })).status, 400);
  const fin = await call('komite', 'POST', `/sdm/oppe/${id}/final`, { rekomendasi: auto, catatan_komite: 'Rapat komite medik 1', tindak_lanjut: 'Evaluasi terfokus 3 bulan' });
  assert.equal(fin.status, 200, JSON.stringify(fin.json));
  assert.equal(fin.json.data.status, 'FINAL');
  assert.ok(fin.json.data.data_otomatis.ambang.length > 0, 'ambang di-snapshot');
  assert.equal((await call('sejawat', 'POST', `/sdm/oppe/${id}/sejawat`, { aspek })).status, 409);
  const ambang = await call('komite', 'PUT', '/sdm/oppe/indikator/MORTALITAS', { target: 3, ambang_kritis: 2, minimal_kasus: 10, aktif: true });
  assert.equal(ambang.status, 400, 'ambang kritis TURUN harus ≥ target');
});

test('Audit klinis: rencana → sampel → penilaian → analisis → selesai → re-audit', opts, async () => {
  await persiapan();
  const body = {
    judul: `Audit pneumonia ${T}`, topik: 'Pneumonia komunitas, volume tinggi', standar_acuan: 'PPK pneumonia RS', jenis_kunjungan: ['RI'], icd10_awalan: ['J18'], dokter_id: D.dokter,
    periode_dari: '2018-05-01', periode_sampai: '2018-05-31', kriteria: [{ kode: 'K1', uraian: 'Kultur sebelum antibiotik', target_persen: 80 }, { kode: 'K2', uraian: 'Antibiotik ≤ 4 jam', target_persen: 90 }],
  };
  assert.equal((await call('auditor', 'POST', '/mutu/audit-klinis', body)).status, 403);
  assert.equal((await call('komite', 'POST', '/mutu/audit-klinis', { ...body, kriteria: [body.kriteria[0], body.kriteria[0]] })).status, 422);
  const pra = await call('komite', 'POST', '/mutu/audit-klinis/pratinjau', body);
  assert.equal(pra.json.data.populasi, 1);
  const r = await call('komite', 'POST', '/mutu/audit-klinis', body);
  assert.equal(r.status, 201);
  const id = r.json.data.id;
  ids.audit.push(id);
  const s = await call('komite', 'POST', `/mutu/audit-klinis/${id}/sampel`, {});
  assert.equal(s.status, 200, JSON.stringify(s.json));
  assert.equal(s.json.data.jumlah_sampel, 1);
  const sampel = (await call('auditor', 'GET', `/mutu/audit-klinis/${id}/sampel`)).json.data;
  assert.equal(sampel[0].kunjungan_id, D.k1);
  assert.ok(!('nama' in sampel[0]));
  const ringkas = await call('auditor', 'GET', `/mutu/audit-klinis/${id}/sampel/${sampel[0].id}`);
  assert.equal(ringkas.status, 200);
  assert.ok(ringkas.json.data.diagnosa.some((d) => d.icd10_kode === 'J18.9'));
  assert.equal((await call('auditor', 'PUT', `/mutu/audit-klinis/${id}/sampel/${sampel[0].id}`, { hasil: { K1: 'YA' } })).status, 400);
  assert.equal((await call('auditor', 'PUT', `/mutu/audit-klinis/${id}/sampel/${sampel[0].id}`, { hasil: { K1: 'YA', K2: 'TIDAK', K9: 'YA' } })).status, 400);
  assert.equal((await call('auditor', 'PUT', `/mutu/audit-klinis/${id}/sampel/${sampel[0].id}`, { hasil: { K1: 'YA', K2: 'TIDAK' } })).status, 200);
  assert.equal((await call('komite', 'POST', `/mutu/audit-klinis/${id}/selesai`, { analisis: 'Antibiotik terlambat', rencana_perbaikan: 'Protokol antibiotik ≤ 1 jam' })).status, 409);
  assert.equal((await call('komite', 'POST', `/mutu/audit-klinis/${id}/analisis`)).status, 200);
  assert.equal((await call('komite', 'POST', `/mutu/audit-klinis/${id}/selesai`, { analisis: 'Antibiotik terlambat', rencana_perbaikan: 'Protokol antibiotik ≤ 1 jam', tanggal_reaudit: '2018-09-01' })).status, 200);
  const det = (await call('komite', 'GET', `/mutu/audit-klinis/${id}`)).json.data;
  assert.equal(det.rekap.kriteria.find((k) => k.kode === 'K1').kepatuhan, 100);
  assert.equal(det.rekap.kriteria.find((k) => k.kode === 'K2').tercapai, false);
  assert.equal(det.rekap.patuh_semua, 0);
  const re = await call('komite', 'POST', `/mutu/audit-klinis/${id}/reaudit`, { periode_dari: '2018-09-01', periode_sampai: '2018-10-31' });
  assert.equal(re.status, 201);
  ids.audit.push(re.json.data.id);
  assert.equal(re.json.data.siklus, 2);
  assert.equal((await call('komite', 'POST', `/mutu/audit-klinis/${id}/reaudit`, { periode_dari: '2018-09-01', periode_sampai: '2018-10-31' })).status, 409);
  const reDet = (await call('komite', 'GET', `/mutu/audit-klinis/${re.json.data.id}`)).json.data;
  assert.equal(reDet.induk.id, id);
});

// ============================================================================ PPRA SIRS
test('PPRA: kepatuhan empiris (3.19.8), laporan RL 3.19.x & line list AMR', opts, async () => {
  await persiapan();
  const kand = await call('ppra', 'GET', '/farmasi-klinis/ppra-empiris/kandidat?dari=2018-05-01&sampai=2018-05-31');
  assert.equal(kand.status, 200);
  assert.ok(kand.json.data.some((k) => k.kunjungan_id === D.k1 && k.diagnosis.includes('PNEUMONIA')));
  const entri = (patuh) => ({ diagnosis: 'PNEUMONIA', antibiotik: 'Seftriakson', tepat_jenis: true, tepat_dosis: true, tepat_interval: patuh, tepat_rute: true });
  assert.equal((await call('ppra', 'PUT', `/farmasi-klinis/ppra-empiris/kunjungan/${D.k1}`, { tanggal_mulai_terapi: '2018-06-30', ruang: 'NON_ICU', penilaian: [entri(true)] })).status, 422);
  assert.equal((await call('ppra', 'PUT', `/farmasi-klinis/ppra-empiris/kunjungan/${D.k1}`, { tanggal_mulai_terapi: '2018-05-06', ruang: 'NON_ICU', penilaian: [entri(true), entri(true)] })).status, 422);
  assert.equal((await call('ppra', 'PUT', `/farmasi-klinis/ppra-empiris/kunjungan/${D.krj}`, { tanggal_mulai_terapi: '2018-05-28', ruang: 'NON_ICU', penilaian: [entri(true)] })).status, 400);
  assert.equal((await call('pelapor', 'PUT', `/farmasi-klinis/ppra-empiris/kunjungan/${D.k1}`, { tanggal_mulai_terapi: '2018-05-06', ruang: 'NON_ICU', penilaian: [entri(true)] })).status, 403);
  const ok1 = await call('ppra', 'PUT', `/farmasi-klinis/ppra-empiris/kunjungan/${D.k1}`, { tanggal_mulai_terapi: '2018-05-06', ruang: 'NON_ICU', penilaian: [entri(true)] });
  assert.equal(ok1.status, 200, JSON.stringify(ok1.json));
  assert.equal(ok1.json.data.patuh, 1);
  const ok2 = await call('ppra', 'PUT', `/farmasi-klinis/ppra-empiris/kunjungan/${D.k4}`, { tanggal_mulai_terapi: '2018-05-06', ruang: 'ICU', penilaian: [entri(false)] });
  assert.equal(ok2.json.data.kelompok_usia, 'ANAK', 'usia dihitung server');
  assert.equal(ok2.json.data.patuh, 0);

  const l8 = await call('pelapor', 'GET', '/pelaporan/ppra-sirs/PPRA-3.19.8?tahun=2018&triwulan=2');
  assert.equal(l8.status, 200);
  const pas = l8.json.data.tables[1].rows;
  assert.ok(pas[0].nilai >= 2 && pas[1].nilai >= 1);
  const l2 = await call('ppra', 'GET', '/pelaporan/ppra-sirs/PPRA-3.19.2?tahun=2018&bulan=5');
  assert.ok(l2.json.data.tables[0].rows[0].numerator >= 2);
  const l7 = await call('ppra', 'GET', '/pelaporan/ppra-sirs/PPRA-3.19.7?tahun=2018&bulan=5');
  const cre = l7.json.data.tables[0].rows.find((r) => r.fenotipe.startsWith('CRE'));
  assert.ok(cre.total >= 1);
  const l6 = await call('ppra', 'GET', '/pelaporan/ppra-sirs/PPRA-3.19.6?tahun=2018&bulan=5');
  const kp = l6.json.data.tables[0].rows.find((r) => r.organisme === 'Klebsiella pneumoniae' && r.antibiotik.includes('MEM'));
  assert.equal(kp.persen_r, 100);
  assert.equal((await call('ppra', 'GET', '/pelaporan/ppra-sirs/RL3.19?tahun=2018')).status, 400);
  assert.equal((await call('ppra', 'GET', '/pelaporan/ppra-sirs/PPRA-3.19.2?tahun=2018&bulan=5&triwulan=2')).status, 422);
  assert.equal((await call('tanpa', 'GET', '/pelaporan/ppra-sirs/PPRA-3.19.2?tahun=2018')).status, 403);
  const csv = await call('ppra', 'GET', '/pelaporan/ppra-sirs/PPRA-3.19.8?tahun=2018&triwulan=2&format=csv');
  assert.equal(csv.status, 200);
  assert.equal((await call('pelapor', 'GET', '/pelaporan/ppra-sirs/PPRA-3.19.8?tahun=2018&triwulan=2&format=csv')).status, 403);
  // RL 3.19 Cara Bayar (Juknis 6.3) tidak terganggu
  assert.equal((await call('pelapor', 'GET', '/pelaporan/rl/RL3.19?tahun=2018')).json.data.judul, 'RL 3.19 — Cara Bayar');

  assert.equal((await call('pelapor', 'GET', '/pelaporan/ppra-sirs/line-list?dari=2018-05-01&sampai=2018-05-31')).status, 403);
  const tanpaDedup = await call('ppra', 'GET', '/pelaporan/ppra-sirs/line-list?dari=2018-05-01&sampai=2018-05-31&dedup=0');
  const denganDedup = await call('ppra', 'GET', '/pelaporan/ppra-sirs/line-list?dari=2018-05-01&sampai=2018-05-31');
  assert.equal(denganDedup.status, 200);
  const baris = (t) => t.replace(/^﻿/, '').trim().split(/\r?\n/).length - 1;
  assert.ok(baris(tanpaDedup.teks) > baris(denganDedup.teks), 'isolat duplikat dibuang');
  assert.ok(!denganDedup.teks.includes('PASIEN C2') && !denganDedup.teks.includes(`C2A${T}`), 'tanpa nama/No. RM');
  assert.match(denganDedup.teks, /MEM \(S\/I\/R\)/);
  const who = await call('ppra', 'GET', '/pelaporan/ppra-sirs/line-list?dari=2018-05-01&sampai=2018-05-31&format=WHONET');
  assert.match(who.teks, /PATIENT_ID,SEX,AGE/);
  assert.match(who.teks, /MEM_NM/);
});

// ============================================================================ DOSIS RADIASI
test('Dosis radiasi: DRL, input manual + justifikasi, RDSR & HL7, rekap, kumulatif', opts, async () => {
  await persiapan();
  const drl = await call('ppr', 'POST', '/dosis-radiasi/drl', { nama: `CT kepala ${T}`, modalitas: 'CT', layanan_id: D.layananCt, kelompok_usia: 'DEWASA', besaran: 'CTDIVOL', nilai: 50, sumber: 'DRL lokal uji' });
  assert.equal(drl.status, 201, JSON.stringify(drl.json));
  ids.drl.push(drl.json.data.id);
  assert.equal((await call('ppr', 'POST', '/dosis-radiasi/drl', { nama: 'dup', modalitas: 'CT', layanan_id: D.layananCt, kelompok_usia: 'DEWASA', besaran: 'CTDIVOL', nilai: 60, sumber: 'x' })).status, 409);
  assert.equal((await call('radiografer', 'POST', '/dosis-radiasi/drl', { nama: 'x', modalitas: 'CT', besaran: 'CTDIVOL', nilai: 1, sumber: 'x' })).status, 403);
  const tolak = await call('radiografer', 'PUT', `/dosis-radiasi/item/${D.itemRad}`, { ctdivol_mgy: 60, dlp_mgycm: 1200, kvp: 120 });
  assert.equal(tolak.status, 422, 'melebihi DRL tanpa justifikasi ditolak');
  assert.ok(tolak.json.error.details.catatan);
  const simpan = await call('radiografer', 'PUT', `/dosis-radiasi/item/${D.itemRad}`, { ctdivol_mgy: 60, dlp_mgycm: 1200, kvp: 120, catatan: 'Pasien obesitas, protokol khusus' });
  assert.equal(simpan.status, 200);
  assert.equal(simpan.json.data.melebihi_drl, 1);
  assert.equal((await call('radiografer', 'PUT', `/dosis-radiasi/item/${D.itemRad}`, { ctdivol_mgy: -1 })).status, 422);
  assert.equal((await call('radiografer', 'POST', '/dosis-radiasi/terima', { acsn: D.acsn, kejadian: [{ kode: '113830', nilai: 40 }] })).status, 403);
  const rdsr = await call('gateway', 'POST', '/dosis-radiasi/terima', { acsn: D.acsn, sumber: 'RDSR', kejadian: [{ kode: '113830', nilai: 40, satuan: 'mGy' }, { kode: '999', nilai: 1 }] });
  assert.equal(rdsr.status, 201, JSON.stringify(rdsr.json));
  assert.equal(rdsr.json.data.peringatan.length, 0);
  assert.equal(rdsr.json.data.diabaikan.length, 1);
  const row = await queryOne('SELECT ctdivol_mgy, dlp_mgycm, sumber, melebihi_drl FROM radiasi_dosis WHERE order_item_id = ?', [D.itemRad]);
  assert.deepEqual([Number(row.ctdivol_mgy), Number(row.dlp_mgycm), row.sumber, row.melebihi_drl], [40, 1200, 'RDSR', 0], 'RDSR hanya menimpa besaran yang dikirim');
  assert.equal((await call('gateway', 'POST', '/dosis-radiasi/terima', { acsn: 'TIDAKADA999', kejadian: [{ kode: '113830', nilai: 4 }] })).status, 404);
  // HL7 ORU dosis-saja lewat gateway
  const H = await import('../src/modules/hl7/hl7.js');
  const { prosesOru } = await import('../src/modules/hl7/hl7.service.js');
  const oru = ['MSH|^~\\&|RIS|RS|SIMRS|RS|20180507100000||ORU^R01|C2' + T + '|P|2.5', `PID|1||C2A${T}`, `OBR|1|${D.noRad}|||||||||||||||||${D.acsn}`, 'OBX|1|NM|113830^Mean CTDIvol^DCM||55|mGy|||||F'].join('\r');
  const h = await prosesOru(H.parseHl7(oru), 'UJI');
  assert.equal(h.jumlah, 1);
  const row2 = await queryOne('SELECT ctdivol_mgy, sumber, melebihi_drl FROM radiasi_dosis WHERE order_item_id = ?', [D.itemRad]);
  assert.deepEqual([Number(row2.ctdivol_mgy), row2.sumber, row2.melebihi_drl], [55, 'HL7', 1]);
  const rekap = await call('radiografer', 'GET', '/dosis-radiasi/rekap?dari=2018-05-01&sampai=2018-05-31');
  const g = rekap.json.data.pemeriksaan.find((x) => x.layanan_id === D.layananCt);
  assert.equal(g.besaran.CTDIVOL.drl, 50);
  assert.equal(g.besaran.CTDIVOL.median_melebihi_drl, true);
  const mel = await call('radiografer', 'GET', '/dosis-radiasi/melebihi?dari=2018-05-01&sampai=2018-05-31');
  assert.ok(mel.json.data.some((x) => x.order_item_id === D.itemRad));
  const kum = await call('radiografer', 'GET', `/dosis-radiasi/pasien/${D.p1}`);
  assert.equal(kum.json.data.kumulatif.jumlah_ct, 1);
  assert.equal((await call('radiografer', 'GET', '/dosis-radiasi/ekspor-si-intan?dari=2018-05-01&sampai=2018-05-31')).status, 403);
  const csv = await call('ppr', 'GET', '/dosis-radiasi/ekspor-si-intan?dari=2018-05-01&sampai=2018-05-31');
  assert.equal(csv.status, 200);
  assert.ok(csv.teks.includes('CT kepala uji C2') && !csv.teks.includes('PASIEN C2'));
});

// ============================================================================ KLASIFIKASI RS
test('Klasifikasi RS: simpan grup klasifikasi_rs & kode tarif E-Klaim turunan', opts, async () => {
  await persiapan();
  const ubah = await call('sa', 'PUT', '/pengaturan/klasifikasi_rs', { kelas_jkn: 'B', kelas_jkn_no_keterangan: 'UJI/1', penyelenggara: 'MASYARAKAT', penanaman_modal: 'PMDN', layanan_unggulan: [{ nama: 'Jantung', dasar: 'ORGAN' }] });
  assert.equal(ubah.status, 200, JSON.stringify(ubah.json));
  assert.equal((await call('sa', 'PUT', '/pengaturan/klasifikasi_rs', { kelas_jkn: 'E' })).status, 422);
  assert.equal((await call('tanpa', 'PUT', '/pengaturan/klasifikasi_rs', { kelas_jkn: 'B' })).status, 403);
  const g = await call('sa', 'GET', '/pengaturan/klasifikasi');
  assert.equal(g.json.data.kode_tarif_turunan, 'BS');
  assert.equal((await call('tanpa', 'GET', '/pengaturan/klasifikasi')).status, 403);
  const rl1 = await call('sa', 'GET', '/pelaporan/rl/RL1?tahun=2018');
  assert.ok(rl1.json.data.tables[0].rows.some((r) => String(r.nilai).startsWith('B — UJI/1')));
});

// ============================================================================ PENELITIAN
test('Penelitian: registrasi, izin & etik, akses dataset tersamar beraudit', opts, async () => {
  await persiapan();
  const hari = (h) => new Date(Date.now() + h * 86_400_000).toISOString().slice(0, 10);
  const body = {
    judul: `Penelitian uji ${T}`, jenis: 'RETROSPEKTIF_RM', ringkasan: 'Studi retrospektif luaran pneumonia rawat inap di RS uji.', peneliti_utama: 'dr. Uji', institusi: 'FK Uji', kategori_peneliti: 'STAF_RS',
    pengguna_akses: [userId.peneliti], tanggal_mulai: hari(-1), tanggal_selesai: hari(30),
    lingkup_data: { periode_dari: '2018-05-01', periode_sampai: '2018-05-31', jenis_kunjungan: ['RI'], icd10_awalan: ['J18'] }, variabel: ['JENIS_KELAMIN', 'KELOMPOK_UMUR', 'DIAGNOSIS_UTAMA', 'OBAT'],
  };
  assert.equal((await call('peneliti', 'POST', '/penelitian', { ...body, pengguna_akses: [] })).status, 422);
  const r = await call('peneliti', 'POST', '/penelitian', body);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const id = r.json.data.id;
  ids.pnl.push(id);
  assert.ok(!('salt' in r.json.data));
  assert.equal((await call('peneliti', 'POST', `/penelitian/${id}/putuskan`, { setuju: true, izin_direktur_no: 'X', izin_direktur_tanggal: hari(0) })).status, 403);
  assert.equal((await call('direktur', 'POST', `/penelitian/${id}/putuskan`, { setuju: true, izin_direktur_no: 'IZN/1', izin_direktur_tanggal: hari(0) })).status, 400, 'etik wajib');
  assert.equal((await call('direktur', 'POST', `/penelitian/${id}/putuskan`, { setuju: true })).status, 422);
  assert.equal((await call('unitpnl', 'PUT', `/penelitian/${id}/etik`, { etik_komisi: 'KEPK Uji', etik_no: 'ETK/1', etik_tanggal: hari(-2), etik_berlaku_sampai: hari(60) })).status, 200);
  assert.equal((await call('peneliti', 'GET', `/penelitian/${id}/data`)).status, 403, 'belum disetujui');
  assert.equal((await call('direktur', 'POST', `/penelitian/${id}/putuskan`, { setuju: true, izin_direktur_no: 'IZN/1', izin_direktur_tanggal: hari(0) })).status, 200);
  const ds = await call('peneliti', 'GET', `/penelitian/${id}/data`);
  assert.equal(ds.status, 200, JSON.stringify(ds.json));
  assert.equal(ds.json.meta.total, 2, 'k1 & k4 (J18, RI)');
  const baris = ds.json.data.rows[0];
  assert.equal(baris.diagnosis_utama, 'J18.9');
  assert.match(baris.kode_subjek, /^[0-9A-F]{12}$/);
  assert.ok(!JSON.stringify(ds.json.data).includes('PASIEN C2') && !JSON.stringify(ds.json.data).includes(`C2A${T}`));
  assert.ok(!('umur_tahun' in baris), 'hanya variabel disetujui');
  assert.equal((await call('peneliti2', 'GET', `/penelitian/${id}/data`)).status, 403, 'bukan peneliti terdaftar');
  const csv = await call('peneliti', 'GET', `/penelitian/${id}/data/ekspor`);
  assert.equal(csv.status, 200);
  const log = await call('direktur', 'GET', `/penelitian/${id}/akses-log`);
  assert.equal(log.json.data.length, 2);
  assert.equal((await call('peneliti', 'PATCH', `/penelitian/${id}`, body)).status, 409, 'sudah disetujui');
  assert.equal((await call('peneliti2', 'GET', `/penelitian/${id}`)).status, 403);
});

// ============================================================================ PENDIDIKAN
test('Pendidikan klinik: peserta, rotasi, logbook + verifikasi supervisor, kegiatan', opts, async () => {
  await persiapan();
  const hari = (h) => new Date(Date.now() + h * 86_400_000).toISOString().slice(0, 10);
  const inst = await call('diklat', 'POST', '/pendidikan/institusi', { nama: `FK Uji ${T}`, jenis: 'KEDOKTERAN' });
  assert.equal(inst.status, 201, JSON.stringify(inst.json));
  ids.inst.push(inst.json.data.id);
  const ps = await call('diklat', 'POST', '/pendidikan/peserta', { nama: 'Koas Uji', no_induk: `NIM${T}`, institusi_id: inst.json.data.id, jenjang: 'DOKTER_MUDA', program: 'Kepaniteraan Ilmu Penyakit Dalam', pengguna_id: userId.peserta, tanggal_mulai: hari(-10), tanggal_selesai: hari(90) });
  assert.equal(ps.status, 201, JSON.stringify(ps.json));
  ids.peserta.push(ps.json.data.id);
  assert.equal((await call('diklat', 'POST', '/pendidikan/peserta', { nama: 'Dup', no_induk: `NIM${T}`, institusi_id: inst.json.data.id, jenjang: 'DOKTER_MUDA', program: 'x', tanggal_mulai: hari(-1), tanggal_selesai: hari(1) })).status, 409);
  const rot = await call('diklat', 'POST', '/pendidikan/rotasi', { peserta_id: ps.json.data.id, unit_id: ref.ri.id, stase: 'Penyakit Dalam', supervisor_nakes_id: D.supervisor, tanggal_mulai: hari(-7), tanggal_selesai: hari(20), target_kasus: 2 });
  assert.equal(rot.status, 201, JSON.stringify(rot.json));
  assert.equal((await call('diklat', 'POST', '/pendidikan/rotasi', { peserta_id: ps.json.data.id, unit_id: ref.ri.id, stase: 'Bentrok', supervisor_nakes_id: D.supervisor, tanggal_mulai: hari(0), tanggal_selesai: hari(5) })).status, 409);
  const log = { rotasi_id: rot.json.data.id, tanggal: hari(-1), jenis: 'KASUS', icd10_kode: 'J18.9', uraian: 'Pneumonia komunitas, anamnesis & pemeriksaan fisik', peran: 'DISUPERVISI' };
  assert.equal((await call('peserta', 'POST', '/pendidikan/logbook', { ...log, icd10_kode: null })).status, 422);
  assert.equal((await call('peserta', 'POST', '/pendidikan/logbook', { ...log, tanggal: hari(-30) })).status, 400, 'di luar periode rotasi');
  const l = await call('peserta', 'POST', '/pendidikan/logbook', log);
  assert.equal(l.status, 201, JSON.stringify(l.json));
  const lid = l.json.data.id;
  assert.equal((await call('peserta', 'POST', `/pendidikan/logbook/${lid}/verifikasi`, { setuju: true })).status, 403);
  assert.equal((await call('sup2', 'POST', `/pendidikan/logbook/${lid}/verifikasi`, { setuju: true })).status, 403, 'bukan supervisor rotasi');
  assert.equal((await call('supervisor', 'POST', `/pendidikan/logbook/${lid}/verifikasi`, { setuju: false })).status, 422);
  assert.equal((await call('supervisor', 'POST', `/pendidikan/logbook/${lid}/verifikasi`, { setuju: true })).status, 200);
  assert.equal((await call('peserta', 'PATCH', `/pendidikan/logbook/${lid}`, log)).status, 409);
  assert.equal((await call('supervisor', 'GET', '/pendidikan/logbook?verifikasi_saya=1')).json.data.length, 1);
  assert.equal((await call('sup2', 'GET', '/pendidikan/logbook?verifikasi_saya=1')).json.data.length, 0);
  const keg = await call('supervisor', 'POST', '/pendidikan/kegiatan', { unit_id: ref.ri.id, tanggal: hari(0), jenis: 'BEDSIDE_TEACHING', topik: 'Pneumonia', peserta_ids: [ps.json.data.id], durasi_menit: 60 });
  assert.equal(keg.status, 201, JSON.stringify(keg.json));
  assert.equal(keg.json.data.pendidik_nakes_id, D.supervisor);
  const rek = await call('peserta', 'GET', `/pendidikan/rekap?peserta_id=${ps.json.data.id}`);
  assert.equal(rek.status, 200);
  assert.equal(rek.json.data.rotasi[0].kasus_terverifikasi, 1);
  assert.equal(rek.json.data.rotasi[0].capaian_kasus, 50);
  assert.equal(rek.json.data.kegiatan.jumlah, 1);
  assert.equal((await call('sup2', 'GET', `/pendidikan/peserta/${ps.json.data.id}`)).status, 403);
  assert.equal((await call('supervisor', 'POST', `/pendidikan/rotasi/${rot.json.data.id}/selesai`, { penilaian_akhir: 'Baik, kompeten' })).status, 200);
  assert.equal((await call('peserta', 'POST', '/pendidikan/logbook', log)).status, 409, 'rotasi selesai');
});

after(async () => {
  const hapus = async (sql, p) => {
    try {
      await query(sql, p);
    } catch (e) {
      if (process.env.DEBUG_UJI) console.error(sql, e.message);
    }
  };
  if (!dbOk || !siap) return;
  server?.close();
  if (klasifikasiAsli) await hapus("UPDATE pengaturan SET nilai = ? WHERE kunci = 'klasifikasi_rs'", [JSON.stringify(klasifikasiAsli.nilai)]);
  const { invalidateSettingsCache } = await import('../src/modules/pengaturan/pengaturan.routes.js');
  invalidateSettingsCache();
  const P2 = ids.peserta.length ? ids.peserta : [0];
  await hapus('DELETE FROM didik_kegiatan WHERE dibuat_oleh IN (?)', [ids.pengguna]);
  await hapus('DELETE FROM didik_logbook WHERE peserta_id IN (?)', [P2]);
  await hapus('DELETE FROM didik_rotasi WHERE peserta_id IN (?)', [P2]);
  await hapus('DELETE FROM didik_peserta WHERE id IN (?)', [P2]);
  if (ids.inst.length) await hapus('DELETE FROM didik_institusi WHERE id IN (?)', [ids.inst]);
  if (ids.pnl.length) {
    await hapus('DELETE FROM penelitian_akses_log WHERE penelitian_id IN (?)', [ids.pnl]);
    await hapus('DELETE FROM penelitian WHERE id IN (?)', [ids.pnl]);
  }
  if (ids.drl.length) await hapus('DELETE FROM radiasi_drl WHERE id IN (?)', [ids.drl]);
  await hapus('DELETE FROM radiasi_dosis WHERE kunjungan_id IN (?)', [ids.kunjungan]);
  await hapus('DELETE FROM ppra_kepatuhan_empiris WHERE kunjungan_id IN (?)', [ids.kunjungan]);
  for (const a of [...ids.audit].reverse()) await hapus('DELETE FROM audit_klinis WHERE id = ?', [a]);
  if (ids.oppe.length) await hapus('DELETE FROM oppe_penilaian WHERE id IN (?)', [ids.oppe]);
  await hapus('DELETE FROM ppi_kejadian WHERE id IN (?)', [ids.ppi.length ? ids.ppi : [0]]);
  await hapus('DELETE FROM jadwal_operasi WHERE id IN (?)', [ids.jadwal.length ? ids.jadwal : [0]]);
  await hapus('DELETE s FROM mikro_sensitivitas s JOIN mikro_isolat i ON i.id = s.isolat_id JOIN hasil_mikro h ON h.id = i.hasil_mikro_id JOIN order_penunjang_item oi ON oi.id = h.order_item_id WHERE oi.order_id IN (?)', [ids.order]);
  await hapus('DELETE i FROM mikro_isolat i JOIN hasil_mikro h ON h.id = i.hasil_mikro_id JOIN order_penunjang_item oi ON oi.id = h.order_item_id WHERE oi.order_id IN (?)', [ids.order]);
  await hapus('DELETE h FROM hasil_mikro h JOIN order_penunjang_item oi ON oi.id = h.order_item_id WHERE oi.order_id IN (?)', [ids.order]);
  await hapus('DELETE FROM imaging_pantau WHERE order_id IN (?)', [ids.order]);
  await hapus('DELETE FROM order_penunjang_item WHERE order_id IN (?)', [ids.order]);
  await hapus('DELETE FROM order_penunjang WHERE id IN (?)', [ids.order]);
  await hapus('DELETE FROM resep_item WHERE resep_id IN (?)', [ids.resep.length ? ids.resep : [0]]);
  await hapus('DELETE FROM resep WHERE id IN (?)', [ids.resep.length ? ids.resep : [0]]);
  await hapus('DELETE FROM cppt WHERE kunjungan_id IN (?)', [ids.kunjungan]);
  await hapus('DELETE FROM diagnosa WHERE kunjungan_id IN (?)', [ids.kunjungan]);
  await hapus('DELETE FROM akses_rm_log WHERE kunjungan_id IN (?) OR pasien_id IN (?)', [ids.kunjungan, ids.pasien]);
  await hapus('DELETE FROM kunjungan WHERE id IN (?)', [ids.kunjungan]);
  await hapus('DELETE FROM pasien WHERE id IN (?)', [ids.pasien]);
  await hapus('DELETE FROM hl7_pesan WHERE pengirim = ?', ['UJI']);
  if (ids.layanan.length) await hapus('DELETE FROM layanan WHERE id IN (?)', [ids.layanan]);
  if (ids.barang.length) await hapus('DELETE FROM barang WHERE id IN (?)', [ids.barang]);
  await hapus('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
  await hapus('DELETE FROM peran WHERE id IN (?)', [ids.peran]);
  await hapus('DELETE FROM nakes WHERE id IN (?)', [ids.nakes]);
  const { pool } = await import('../src/db/pool.js');
  await pool.end();
});
