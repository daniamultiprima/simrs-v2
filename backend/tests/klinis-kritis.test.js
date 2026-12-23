/**
 * Uji KLINIS KRITIS (P2-01 ICU flowsheet & skor, P2-05 IGD & RRT, P2-04 kamar operasi lanjut).
 *
 *  1. Fungsi murni: SOFA (Vincent 1996), APACHE II + risiko kematian (Knaus 1985), qSOFA, volume infus
 *     per jam dari titrasi, konversi dosis ↔ laju pompa, rekap balans, keputusan NEWS2 → RRT,
 *     metrik IGD, utilisasi OK, kelayakan paket steril.
 *  2. E2E (createApp().listen(0) + cookie JWT) terhadap DATABASE UJI (bukan 3306):
 *     ICU observasi → tanda_vital/NEWS2, cairan, infus & titrasi (cek konsistensi), flowsheet & balans,
 *     skor; RRT otomatis dari NEWS2 ≥ 7 + siklus respons; IGD waktu tiba → response time → kinerja;
 *     OK checklist pra-operasi + serah terima (petugas berbeda), pindai paket CSSD → recall menunjukkan
 *     pasien terdampak, utilisasi; penolakan izin (403) & validasi (422).
 *
 *   DB_PORT=3307 DB_NAME=gap_e_test node --test tests/klinis-kritis.test.js
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const skor = await import('../src/modules/icu/skor.js');
const icu = await import('../src/modules/icu/icu.service.js');
const rrt = await import('../src/modules/rrt/rrt.service.js');
const igd = await import('../src/modules/igd-mutu/igd.service.js');
const okl = await import('../src/modules/kamar-operasi/ok-lanjut.js');
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { formatDate, formatDateTime } = await import('../src/utils/date.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM icu_observasi LIMIT 1');
    await queryOne('SELECT 1 FROM rrt_aktivasi LIMIT 1');
    await queryOne('SELECT 1 FROM ok_paket_steril LIMIT 1');
    await queryOne("SELECT id FROM pengguna WHERE username = 'admin'");
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 640–643 tidak tersedia' };

// =============================================================================
// FUNGSI MURNI
// =============================================================================
test('SOFA: poin per sistem sesuai Vincent 1996 (dukungan napas, vasopresor, urin)', () => {
  const s = skor.hitungSofa({ pao2: 80, fio2: 0.5, dukungan_napas: true, trombosit: 45, bilirubin: 2.5, norepinefrin: 0.15, gcs: 9, kreatinin: 3.6 });
  assert.equal(s.rincian.respirasi.skor, 3); // P/F 160 dengan ventilasi
  assert.equal(s.rincian.koagulasi.skor, 3);
  assert.equal(s.rincian.hati.skor, 2);
  assert.equal(s.rincian.kardiovaskular.skor, 4);
  assert.equal(s.rincian.ssp.skor, 3);
  assert.equal(s.rincian.ginjal.skor, 3);
  assert.equal(s.skor, 18);
  assert.equal(s.lengkap, true);
  // Tanpa dukungan napas, P/F < 200 dibatasi poin 2; FiO2 dalam persen diterima.
  assert.equal(skor.hitungSofa({ pao2: 80, fio2: 50 }).rincian.respirasi.skor, 2);
  assert.equal(skor.hitungSofa({ pao2: 90, fio2: 1, dukungan_napas: 1 }).rincian.respirasi.skor, 4);
  // Kardiovaskular: MAP < 70 → 1; dopamin ≤ 5 / dobutamin → 2; dopamin > 5 → 3; dopamin > 15 → 4.
  assert.equal(skor.hitungSofa({ map: 65 }).rincian.kardiovaskular.skor, 1);
  assert.equal(skor.hitungSofa({ map: 75, dobutamin: 5 }).rincian.kardiovaskular.skor, 2);
  assert.equal(skor.hitungSofa({ dopamin: 8 }).rincian.kardiovaskular.skor, 3);
  assert.equal(skor.hitungSofa({ dopamin: 16 }).rincian.kardiovaskular.skor, 4);
  assert.equal(skor.hitungSofa({ epinefrin: 0.1 }).rincian.kardiovaskular.skor, 3);
  // Ginjal: urin < 200 mL/hari → 4 walau kreatinin normal.
  assert.equal(skor.hitungSofa({ kreatinin: 1.0, urin_ml_24j: 150 }).rincian.ginjal.skor, 4);
  assert.equal(skor.hitungSofa({ kreatinin: 1.0, urin_ml_24j: 450 }).rincian.ginjal.skor, 3);
  // Parsial: komponen tanpa data dicatat.
  const p = skor.hitungSofa({ gcs: 15 });
  assert.equal(p.skor, 0);
  assert.equal(p.lengkap, false);
  assert.ok(p.hilang.includes('respirasi'));
});

test('APACHE II: APS + umur + penyakit kronis, A-aDO2, gagal ginjal akut, prediksi mortalitas (Knaus 1985)', () => {
  const v = { suhu: 39.5, map: 65, nadi: 120, respirasi: 30, fio2: 0.4, pao2: 58, ph: 7.28, natrium: 128, kalium: 3.2, kreatinin: 2.1, hematokrit: 28, leukosit: 18, gcs: 12, umur: 67, penyakit_kronis: true, jenis_admisi: 'NON_OPERATIF', kategori_diagnosis: 'NO_SEPSIS' };
  const a = skor.hitungApache2(v);
  assert.equal(a.aps, 25);
  assert.equal(a.poin_umur, 5);
  assert.equal(a.poin_kronis, 5);
  assert.equal(a.skor, 35);
  assert.equal(a.lengkap, true);
  assert.equal(a.prediksi_mortalitas, 84.6); // logit −3,517 + 35×0,146 + 0,113
  // Kronis pada pasca-bedah elektif = 2 poin; pasca-bedah darurat = 5 + koefisien 0,603.
  assert.equal(skor.hitungApache2({ ...v, jenis_admisi: 'PASCA_BEDAH_ELEKTIF' }).poin_kronis, 2);
  assert.ok(skor.prediksiMortalitasApache(20, 'OP_GI_NEOPLASMA', 'PASCA_BEDAH_DARURAT') > skor.prediksiMortalitasApache(20, 'OP_GI_NEOPLASMA', 'PASCA_BEDAH_ELEKTIF'));
  assert.equal(skor.prediksiMortalitasApache(20, null), null);
  // Gagal ginjal akut menggandakan poin kreatinin.
  assert.equal(skor.hitungApache2({ kreatinin: 2.1, gagal_ginjal_akut: true }).rincian.kreatinin.skor, 6);
  // FiO2 ≥ 0,5 → A-aDO2 = 0,6×713 − 40/0,8 − 100 = 278 → +2.
  assert.equal(skor.hitungAaDo2(0.6, 100, 40), 278);
  assert.equal(skor.hitungApache2({ fio2: 60, pao2: 100, paco2: 40 }).rincian.oksigenasi.skor, 2);
  // Batas tabel.
  const poin = (k, x) => skor.hitungApache2({ [k]: x }).rincian[k]?.skor;
  assert.equal(poin('suhu', 38.4), 0);
  assert.equal(poin('suhu', 38.5), 1);
  assert.equal(poin('suhu', 29.9), 4);
  assert.equal(poin('map', 49), 4);
  assert.equal(poin('nadi', 39), 4);
  assert.equal(poin('respirasi', 5), 4);
  assert.equal(poin('natrium', 110), 4);
  assert.equal(poin('kalium', 2.4), 4);
  assert.equal(poin('hematokrit', 19.9), 4);
  assert.equal(poin('leukosit', 0.9), 4);
  assert.equal(skor.hitungApache2({ ph: 7.33 }).rincian.asam_basa.skor, 0);
  assert.equal(skor.hitungApache2({ ph: 7.32 }).rincian.asam_basa.skor, 2);
  assert.equal(skor.hitungApache2({ hco3: 14 }).rincian.asam_basa.skor, 4, 'HCO3 dipakai bila tanpa AGD');
  assert.equal(skor.poinUmur(44), 0);
  assert.equal(skor.poinUmur(75), 6);
  // Variabel tidak diukur = 0 poin, tercatat di `hilang`.
  const kosong = skor.hitungApache2({ gcs: 15 });
  assert.equal(kosong.skor, 0);
  assert.ok(kosong.hilang.includes('suhu') && !kosong.lengkap);
});

test('qSOFA ≥ 2 positif (Sepsis-3)', () => {
  assert.equal(skor.hitungQsofa({ respirasi: 24, gcs: 14, sistolik: 110 }).skor, 2);
  assert.equal(skor.hitungQsofa({ respirasi: 24, gcs: 14, sistolik: 110 }).positif, true);
  assert.equal(skor.hitungQsofa({ respirasi: 18, gcs: 15, sistolik: 100 }).skor, 1);
});

test('Volume infus kontinu per jam dihitung dari jejak titrasi', () => {
  const dari = new Date('2026-11-05T07:00:00').getTime();
  const tit = [
    { waktu: '2026-11-05 07:00:00', laju_ml_jam: 10 },
    { waktu: '2026-11-05 07:30:00', laju_ml_jam: 20 },
  ];
  const v = icu.volumeInfusPerJam(tit, '2026-11-05 08:30:00', dari, 3, dari + 10 * 3_600_000);
  assert.deepEqual(v, [15, 10, 0]);
  assert.equal(icu.volumeInfusRentang(tit, '2026-11-05 08:30:00', 0, dari + 24 * 3_600_000), 25);
  // Masih berjalan → dibatasi "sekarang".
  assert.deepEqual(icu.volumeInfusPerJam(tit, null, dari, 2, dari + 90 * 60_000), [15, 10]);
});

test('Dosis ↔ laju pompa & penolakan program pompa yang tidak konsisten', () => {
  const nore = { satuan_dosis: 'MCG_KG_MENIT', konsentrasi: 80, konsentrasi_satuan: 'MCG_ML', berat_badan: 70 }; // 4 mg / 50 mL
  assert.equal(icu.lajuDariDosis(nore, 0.1), 5.25);
  assert.equal(icu.lajuDariDosis({ ...nore, konsentrasi: 0.08, konsentrasi_satuan: 'MG_ML' }, 0.1), 5.25);
  assert.ok(Math.abs(icu.dosisDariLaju(nore, 5.25) - 0.1) < 1e-9);
  assert.deepEqual(icu.selaraskanTitrasi(nore, { dosis: 0.1 }), { dosis: 0.1, laju_ml_jam: 5.25 });
  assert.deepEqual(icu.selaraskanTitrasi(nore, { laju_ml_jam: 10.5 }), { dosis: 0.2, laju_ml_jam: 10.5 });
  assert.throws(() => icu.selaraskanTitrasi(nore, { dosis: 0.1, laju_ml_jam: 10 }), /tidak sesuai dosis/);
  assert.throws(() => icu.selaraskanTitrasi({ satuan_dosis: 'MCG_KG_MENIT' }, { dosis: 0.1 }), /Laju \(mL\/jam\) wajib/);
  assert.equal(icu.lajuDariDosis({ satuan_dosis: 'UNIT_JAM', konsentrasi: 1, konsentrasi_satuan: 'UNIT_ML' }, 4), 4); // insulin 50 U/50 mL
  assert.equal(icu.lajuDariDosis({ satuan_dosis: 'UNIT_JAM', konsentrasi: 1, konsentrasi_satuan: 'MG_ML' }, 4), null);
  assert.equal(icu.dosisMcgKgMenit(nore, { dosis: null, laju_ml_jam: 5.25 }), 0.1);
});

test('Rekap balans cairan per jam, total, urin mL/kg/jam, IWL estimasi terpisah', () => {
  const dariMs = new Date('2026-11-05T07:00:00').getTime();
  const rek = icu.rekapCairan({
    dariMs,
    jumlahJam: 24,
    beratBadan: 50,
    cairan: [
      { waktu: '2026-11-05 07:10:00', arah: 'MASUK', jenis: 'ORAL', volume_ml: 200 },
      { waktu: '2026-11-05 08:00:00', arah: 'KELUAR', jenis: 'URIN', volume_ml: 100 },
      { waktu: '2026-11-06 07:00:00', arah: 'KELUAR', jenis: 'URIN', volume_ml: 999 }, // di luar jendela
    ],
    infus: [{ volume_per_jam: [10, 10, ...Array(22).fill(0)] }],
  });
  assert.equal(rek.per_jam[0].total_masuk, 210);
  assert.equal(rek.per_jam[1].balans, -90);
  assert.equal(rek.per_jam[1].balans_kumulatif, 120);
  assert.equal(rek.per_jam[1].urin_ml_kg_jam, 2);
  assert.equal(rek.total.total_masuk, 220);
  assert.equal(rek.total.total_keluar, 100);
  assert.equal(rek.total.balans, 120);
  assert.equal(rek.total.masuk.INFUS_KONTINU, 20);
  assert.equal(rek.total.iwl_estimasi, 750); // 15 mL/kg/hari × 50 kg
  assert.equal(rek.total.balans_dengan_iwl, -630);
});

test('NEWS2 → keputusan respons (RRT otomatis hanya di luar ICU/OK/IGD)', () => {
  assert.equal(rrt.keputusanNews2({ skor: 7 }, { unitJenis: 'RAWAT_INAP', kunjunganJenis: 'RI' }), 'AKTIVASI_RRT');
  assert.equal(rrt.keputusanNews2({ skor: 9 }, { unitJenis: 'ICU', kunjunganJenis: 'RI' }), 'PERINGATAN');
  assert.equal(rrt.keputusanNews2({ skor: 8 }, { unitJenis: 'IGD', kunjunganJenis: 'IGD' }), 'PERINGATAN');
  assert.equal(rrt.keputusanNews2({ skor: 5 }, { unitJenis: 'RAWAT_INAP' }), 'PERINGATAN');
  assert.equal(rrt.keputusanNews2({ skor: 3, ada_skor_3: true }, { unitJenis: 'RAWAT_INAP' }), 'PERINGATAN');
  assert.equal(rrt.keputusanNews2({ skor: 2 }, { unitJenis: 'RAWAT_INAP' }), 'TIDAK_ADA');
  assert.equal(rrt.keputusanNews2({ skor: null }), 'TIDAK_ADA');
});

test('IGD: door-to-triage/doctor, LOS, boarding & persentil', () => {
  const d = igd.hitungDurasi({
    waktu_tiba: '2026-11-05 10:00:00', waktu_daftar: '2026-11-05 10:04:00', triase_at: '2026-11-05 10:02:00', waktu_dokter_at: '2026-11-05 10:06:00',
    status: 'SELESAI', waktu_selesai: '2026-11-05 14:30:00', keputusan_rawat_at: '2026-11-05 12:00:00', admisi_ri_at: '2026-11-05 14:30:00',
  });
  assert.equal(d.door_to_triage, 2);
  assert.equal(d.door_to_doctor, 6);
  assert.equal(d.sumber_dokter, 'DOKTER');
  assert.equal(d.los, 270);
  assert.equal(d.boarding, 150);
  // Fallback: tanpa waktu_tiba → waktu_daftar; tanpa waktu_dokter_at → "Mulai Layani".
  const f = igd.hitungDurasi({ waktu_daftar: '2026-11-05 10:00:00', waktu_mulai: '2026-11-05 10:03:00', status: 'DILAYANI' });
  assert.equal(f.door_to_doctor, 3);
  assert.equal(f.sumber_dokter, 'MULAI_LAYANI');
  assert.equal(igd.persentil([1, 2, 3, 4], 50), 2.5);
  assert.equal(igd.persentil([], 50), null);
  const r = igd.ringkas([{ door_to_doctor: 4, los: 300 }, { door_to_doctor: 8, los: 420 }], { ambangDokter: 5, ambangLosJam: 6 });
  assert.equal(r.door_to_doctor.persen_patuh, 50);
  assert.equal(r.los.lebih_ambang, 1);
});

test('Utilisasi OK: jam tersedia, utilisasi, kasus pertama tepat waktu, turnover, pembatalan', () => {
  assert.deepEqual(okl.parseHariKerja('1-5'), [1, 2, 3, 4, 5]);
  assert.deepEqual(okl.parseHariKerja('1,3,5'), [1, 3, 5]);
  assert.deepEqual(okl.hariOperasional('2026-11-01', '2026-11-03', [1, 2, 3, 4, 5, 6]), ['2026-11-02', '2026-11-03']); // 1 Nov 2026 = Minggu
  const base = { tanggal_operasi: '2026-11-02', ruang_ok: 1, ruang_nama: 'OK 1', prioritas: 'ELEKTIF', pernah_ditunda: 0 };
  const rows = [
    { ...base, id: 1, jam_mulai: '08:00:00', durasi_menit: 60, status: 'SELESAI', masuk_ok_at: '2026-11-02 08:10:00', mulai_at: '2026-11-02 08:20:00', selesai_at: '2026-11-02 09:10:00', keluar_ok_at: '2026-11-02 09:20:00' },
    { ...base, id: 2, jam_mulai: '10:00:00', durasi_menit: 90, status: 'SELESAI', masuk_ok_at: '2026-11-02 09:50:00', mulai_at: '2026-11-02 10:00:00', selesai_at: '2026-11-02 11:20:00', keluar_ok_at: '2026-11-02 11:30:00' },
    { ...base, id: 3, jam_mulai: '13:00:00', durasi_menit: 60, status: 'BATAL', alasan_batal: 'Pasien demam' },
    { ...base, id: 4, tanggal_operasi: '2026-11-03', jam_mulai: '08:00:00', durasi_menit: 60, status: 'SELESAI', masuk_ok_at: '2026-11-03 08:40:00', mulai_at: '2026-11-03 08:50:00', selesai_at: '2026-11-03 15:30:00', keluar_ok_at: '2026-11-03 15:40:00' },
  ];
  const u = okl.hitungUtilisasi(rows, { dari: '2026-11-01', sampai: '2026-11-03', jamBuka: '07:00', jamTutup: '15:00', hariKerja: [1, 2, 3, 4, 5, 6], toleransi: 15, ruang: [{ id: 1, nama: 'OK 1' }] });
  const r = u.ringkasan;
  assert.equal(u.periode.hari_operasional, 2);
  assert.equal(r.menit_tersedia, 960);
  assert.equal(r.dijadwalkan, 4);
  assert.equal(r.terlaksana, 3);
  assert.equal(r.batal, 1);
  assert.equal(r.persen_batal, 25);
  // Dalam jam: 70 + 100 + (08:40–15:00 = 380) = 550; lembur 40 menit (15:00–15:40).
  assert.equal(r.menit_terpakai, 550);
  assert.equal(r.menit_lembur, 40);
  assert.equal(r.persen_utilisasi, 57.3);
  assert.equal(r.kasus_pertama, 2);
  assert.equal(r.kasus_pertama_tepat, 1); // 08:10 (tepat, toleransi 15) & 08:40 (terlambat)
  assert.equal(r.turnover_n, 1);
  assert.equal(r.turnover_median, 30); // 09:20 → 09:50
  assert.equal(u.pembatalan.length, 1);
  assert.equal(u.pembatalan[0].alasan, 'Pasien demam');
  assert.throws(() => okl.hitungUtilisasi([], { dari: '2026-11-02', sampai: '2026-11-02', jamBuka: '15:00', jamTutup: '07:00', hariKerja: [1], toleransi: 0, ruang: [] }), /Jam tutup/);
});

test('Paket steril: hanya paket rilis, belum kedaluwarsa, bukan recall', () => {
  const p = { no_paket: 'CS-1', status: 'DIDISTRIBUSIKAN', load_status: 'DIRILIS', indikator_biologis: null, kedaluwarsa: '2026-12-01', no_load: 'AC-1' };
  assert.equal(okl.alasanTolakPakai(p, '2026-11-06'), null);
  assert.equal(okl.alasanTolakPakai({ ...p, status: 'STERIL' }, '2026-11-06'), null);
  assert.match(okl.alasanTolakPakai({ ...p, kedaluwarsa: '2026-11-01' }, '2026-11-06'), /kedaluwarsa/);
  assert.match(okl.alasanTolakPakai({ ...p, status: 'RECALL' }, '2026-11-06'), /RECALL/);
  assert.match(okl.alasanTolakPakai({ ...p, indikator_biologis: 'GAGAL' }, '2026-11-06'), /biologis/);
  assert.match(okl.alasanTolakPakai(null), /tidak ditemukan/);
  assert.equal(okl.praOperasiLengkap({ selesai: true, items: Object.fromEntries(okl.PRA_OPERASI.filter((i) => i.wajib).map((i) => [i.key, true])) }), true);
  assert.equal(okl.praOperasiLengkap({ selesai: true, items: { identitas: true } }), false);
  assert.equal(okl.statusPraOperasi(null), 'BELUM');
});

// =============================================================================
// E2E
// =============================================================================
const RUN = `UJKK${Date.now().toString(36).slice(-5).toUpperCase()}`;
const ids = {};
let server;
let base;
const cookie = {};

async function userUji(username, peranKode) {
  const peran = await queryOne('SELECT id FROM peran WHERE kode = ?', [peranKode]);
  const r = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, 'x', ?)", [username, `Uji ${peranKode}`, peran.id]);
  return r.insertId;
}
const tokenUntuk = async (id) => {
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [id]);
  return `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '20m' })}`;
};

let ready = null;
async function setup() {
  const { createApp } = await import('../src/app.js');
  const admin = await queryOne("SELECT id FROM pengguna WHERE username = 'admin'");
  cookie.admin = await tokenUntuk(admin.id);
  ids.perawat = await userUji(`${RUN.toLowerCase()}.ns`, 'PERAWAT');
  ids.kasir = await userUji(`${RUN.toLowerCase()}.ksr`, 'KASIR');
  cookie.perawat = await tokenUntuk(ids.perawat);
  cookie.kasir = await tokenUntuk(ids.kasir);
  const unit = async (suf, nama, jenis) => (await query('INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, ?)', [`${RUN}${suf}`, nama, jenis])).insertId;
  ids.icu = await unit('I', 'ICU Uji', 'ICU');
  ids.ward = await unit('W', 'Bangsal Uji', 'RAWAT_INAP');
  ids.igd = await unit('G', 'IGD Uji', 'IGD');
  ids.ok = await unit('O', 'OK Uji', 'OK');
  ids.penjamin = (await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'"))?.id ?? (await queryOne('SELECT id FROM penjamin ORDER BY id LIMIT 1')).id;
  ids.dokter = (await queryOne("SELECT id FROM nakes WHERE profesi LIKE 'DOKTER%' ORDER BY id LIMIT 1")).id;
  const pasien = async (n) =>
    (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, 'L', '1958-04-12')", [`${RUN}${n}`.slice(0, 12), `Pasien Uji KK ${n}`])).insertId;
  ids.pIcu = await pasien(1);
  ids.pWard = await pasien(2);
  ids.pIgd = await pasien(3);
  const kemarin = formatDateTime(new Date(Date.now() - 26 * 3_600_000));
  const kunj = async (p, jenis, unitId, suf) =>
    (await query("INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status, waktu_daftar, waktu_mulai) VALUES (?, ?, ?, ?, ?, ?, 'DILAYANI', ?, ?)", [
      `${RUN}-${suf}`, p, jenis, unitId, ids.dokter, ids.penjamin, kemarin, kemarin,
    ])).insertId;
  ids.kIcu = await kunj(ids.pIcu, 'RI', ids.icu, 'I');
  ids.kWard = await kunj(ids.pWard, 'RI', ids.ward, 'W');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}
const siap = () => (ready ??= setup());

async function api(method, path, body, siapa = 'admin') {
  const r = await fetch(`${base}${path}`, { method, headers: { Cookie: cookie[siapa], 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function ok(method, path, body, siapa) {
  const r = await api(method, path, body, siapa);
  assert.ok(r.status < 300, `${method} ${path} → ${r.status} ${JSON.stringify(r.json?.error ?? r.json)}`);
  return r.json.data;
}
const jamLalu = (j) => formatDateTime(new Date(Date.now() - j * 3_600_000));

after(async () => {
  try {
    if (dbOk && ids.icu) {
      const kids = [ids.kIcu, ids.kWard, ids.kIgd, ids.kIgdRi].filter(Boolean);
      const jad = ids.jadwal ? [ids.jadwal, ids.jadwal2].filter(Boolean) : [];
      if (jad.length) {
        await query('DELETE FROM ok_paket_steril WHERE jadwal_id IN (?)', [jad]);
        await query('DELETE FROM laporan_operasi WHERE jadwal_id IN (?)', [jad]);
        await query('DELETE FROM jadwal_operasi WHERE id IN (?)', [jad]);
      }
      if (ids.loadId) {
        await query('DELETE ri FROM cssd_recall_item ri JOIN cssd_recall r ON r.id = ri.recall_id WHERE r.load_id = ?', [ids.loadId]);
        await query('DELETE FROM cssd_recall WHERE load_id = ?', [ids.loadId]);
        await query('DELETE FROM cssd_paket_riwayat WHERE paket_id IN (SELECT id FROM cssd_paket WHERE set_id = ?)', [ids.setId]);
        await query('UPDATE cssd_paket SET asal_paket_id = NULL WHERE set_id = ?', [ids.setId]);
        await query('DELETE FROM cssd_paket WHERE set_id = ?', [ids.setId]);
        await query('DELETE FROM cssd_load WHERE id = ?', [ids.loadId]);
        await query('DELETE FROM cssd_mesin WHERE id = ?', [ids.mesinId]);
        await query('DELETE FROM cssd_set WHERE id = ?', [ids.setId]);
      }
      if (kids.length) {
        await query('DELETE FROM rrt_aktivasi WHERE kunjungan_id IN (?)', [kids]);
        await query('DELETE FROM icu_skor WHERE kunjungan_id IN (?)', [kids]);
        await query('DELETE t FROM icu_infus_titrasi t JOIN icu_infus i ON i.id = t.infus_id WHERE i.kunjungan_id IN (?)', [kids]);
        await query('DELETE FROM icu_infus WHERE kunjungan_id IN (?)', [kids]);
        await query('DELETE FROM icu_cairan WHERE kunjungan_id IN (?)', [kids]);
        await query('DELETE FROM icu_observasi WHERE kunjungan_id IN (?)', [kids]);
        await query('DELETE FROM tanda_vital WHERE kunjungan_id IN (?)', [kids]);
        await query('DELETE FROM triase WHERE kunjungan_id IN (?)', [kids]);
        await query('DELETE FROM kunjungan_waktu WHERE kunjungan_id IN (?)', [kids]);
        await query('DELETE FROM akses_rm_log WHERE kunjungan_id IN (?)', [kids]).catch(() => {});
        await query('UPDATE kunjungan SET kunjungan_asal_id = NULL WHERE id IN (?)', [kids]);
        await query('DELETE FROM antrean WHERE kunjungan_id IN (?)', [kids]).catch(() => {});
        await query('DELETE FROM kunjungan WHERE id IN (?)', [kids]).catch(() => {});
      }
      await query('DELETE FROM rrt_aktivasi WHERE lokasi LIKE ?', [`%${RUN}%`]);
      await query('DELETE FROM pasien WHERE no_rm LIKE ?', [`${RUN}%`]).catch(() => {});
      await query('DELETE FROM pengguna WHERE id IN (?)', [[ids.perawat, ids.kasir]]).catch(() => {});
      await query('DELETE FROM unit WHERE id IN (?)', [[ids.icu, ids.ward, ids.igd, ids.ok]]).catch(() => {});
    }
  } finally {
    server?.close();
    await pool.end();
  }
});

test('E2E ICU: izin, observasi → tanda_vital/NEWS2, cairan, infus & titrasi, flowsheet & balans, skor', opts, async () => {
  await siap();
  assert.equal((await api('GET', '/icu/pasien', null, 'kasir')).status, 403, 'kasir tanpa icu.lihat');
  assert.equal((await api('POST', `/icu/kunjungan/${ids.kIcu}/observasi`, { nadi: 90 }, 'kasir')).status, 403);
  const daftar = await ok('GET', '/icu/pasien');
  assert.ok(daftar.some((r) => r.id === ids.kIcu), 'pasien unit ICU tampil');
  assert.ok(!daftar.some((r) => r.id === ids.kWard), 'pasien bangsal tidak tampil');

  // Validasi lintas kolom
  let r = await api('POST', `/icu/kunjungan/${ids.kIcu}/observasi`, { sistolik: 80, diastolik: 90 });
  assert.equal(r.status, 422);
  r = await api('POST', `/icu/kunjungan/${ids.kIcu}/observasi`, { dukungan_napas: 'SPONTAN', peep: 5 });
  assert.equal(r.status, 422);
  assert.ok(r.json.error.details.peep);
  assert.equal((await api('POST', `/icu/kunjungan/${ids.kIcu}/observasi`, { rass: 7 })).status, 422);

  const obs = await ok('POST', `/icu/kunjungan/${ids.kIcu}/observasi`, {
    waktu: jamLalu(3), sistolik: 95, diastolik: 55, nadi: 118, respirasi: 22, suhu: 38.6, spo2: 94, kesadaran: 'ALERT', gcs_e: 3, gcs_v: 4, gcs_m: 6,
    dukungan_napas: 'VENTILATOR', fio2: 50, vent_mode: 'SIMV', peep: 8, tidal_volume: 450, rr_set: 14, pressure_support: 10, pip: 24, plateau: 20, rass: -2, cpot: 2, cvp: 9, irama: 'SINUS_TAKIKARDIA',
  });
  assert.equal(obs.map, 68); // (95 + 2×55)/3
  assert.equal(obs.map_sumber, 'NIBP');
  assert.equal(obs.gcs_total, 13);
  const ttv = await queryOne('SELECT * FROM tanda_vital WHERE id = ?', [obs.tanda_vital_id]);
  assert.equal(ttv.oksigen_tambahan, 1, 'ventilator = oksigen tambahan NEWS2');
  assert.ok(ttv.skor_ews >= 5, `NEWS2 terhitung (${ttv.skor_ews})`);
  const rmeTtv = await ok('GET', `/rme/kunjungan/${ids.kIcu}/ttv`);
  assert.ok(rmeTtv.some((t) => t.id === obs.tanda_vital_id), 'observasi ICU tampil di tab TTV RME (satu sumber data)');
  // Hanya penulis yang boleh mengubah.
  assert.equal((await api('PATCH', `/icu/observasi/${obs.id}`, { nadi: 100 }, 'perawat')).status, 403);
  const ubah = await ok('PATCH', `/icu/observasi/${obs.id}`, { map_invasif: 70, nadi: 110 });
  assert.equal(ubah.map, 70);
  assert.equal(ubah.map_sumber, 'INVASIF');
  assert.equal(ubah.nadi, 110);

  // Cairan
  assert.equal((await api('POST', `/icu/kunjungan/${ids.kIcu}/cairan`, { arah: 'MASUK', jenis: 'URIN', volume_ml: 100 })).status, 422);
  await ok('POST', `/icu/kunjungan/${ids.kIcu}/cairan`, { waktu: jamLalu(2.5), arah: 'MASUK', jenis: 'ENTERAL', volume_ml: 200 });
  await ok('POST', `/icu/kunjungan/${ids.kIcu}/cairan`, { waktu: jamLalu(1.5), arah: 'KELUAR', jenis: 'URIN', volume_ml: 100 });
  const hapus = await ok('POST', `/icu/kunjungan/${ids.kIcu}/cairan`, { waktu: jamLalu(1), arah: 'KELUAR', jenis: 'DRAIN', volume_ml: 50 });
  assert.equal((await api('DELETE', `/icu/cairan/${hapus.id}`, { alasan: 'x' })).status, 422, 'alasan minimal 3 karakter');
  await ok('DELETE', `/icu/cairan/${hapus.id}`, { alasan: 'Salah pasien' });

  // Infus norepinefrin 4 mg/50 mL, BB 70 kg: 0,1 µg/kg/menit = 5,25 mL/jam
  const inf = await ok('POST', `/icu/kunjungan/${ids.kIcu}/infus`, {
    obat: 'Norepinefrin', kategori: 'VASOPRESOR', vasoaktif: 'NOREPINEFRIN', sediaan: 'Norepinefrin 4 mg dalam 50 mL NaCl 0,9%', konsentrasi: 80, konsentrasi_satuan: 'MCG_ML',
    satuan_dosis: 'MCG_KG_MENIT', berat_badan: 70, mulai_at: jamLalu(2), dosis: 0.1,
  });
  assert.equal(Number(inf.titrasi[0].laju_ml_jam), 5.25);
  const salah = await api('POST', `/icu/infus/${inf.id}/titrasi`, { waktu: jamLalu(1), dosis: 0.2, laju_ml_jam: 5.25 });
  assert.equal(salah.status, 400);
  assert.match(salah.json.error.message, /tidak sesuai dosis/);
  assert.equal((await api('POST', `/icu/infus/${inf.id}/titrasi`, { waktu: jamLalu(2.5), dosis: 0.2 })).status, 422, 'titrasi sebelum titrasi terakhir');
  const t2 = await ok('POST', `/icu/infus/${inf.id}/titrasi`, { waktu: jamLalu(1), dosis: 0.2, alasan: 'MAP < 65' });
  assert.equal(Number(t2.titrasi.at(-1).laju_ml_jam), 10.5);
  await ok('POST', `/icu/infus/${inf.id}/stop`, { alasan: 'MAP stabil' });
  assert.equal((await api('POST', `/icu/infus/${inf.id}/titrasi`, { dosis: 0.1 })).status, 409);

  const fs = await ok('GET', `/icu/kunjungan/${ids.kIcu}/flowsheet`);
  assert.equal(fs.periode.jam.length, 24);
  assert.equal(fs.pasien.no_rm, `${RUN}1`.slice(0, 12));
  const kum = fs.balans_kumulatif_rawat;
  // 200 enteral + (5,25 + 10,5) infus − 100 urin = 115,75
  assert.ok(Math.abs(kum.balans - 115.75) <= 0.2, `balans kumulatif ${kum.balans}`);
  assert.ok(fs.infus.some((i) => i.id === inf.id));

  const tren = await ok('GET', `/icu/kunjungan/${ids.kIcu}/tren?hari=2`);
  assert.ok(tren.titik.some((t) => t.map === 70));

  // Skor: kalkulator, prefill (vasopresor & MAP dari data), simpan
  const h = await ok('POST', '/icu/skor/hitung', { jenis: 'SOFA', input: { gcs: 13, map: 65 } });
  assert.equal(h.skor, 2);
  assert.equal((await api('POST', '/icu/skor/hitung', { jenis: 'SOFA', input: { tidak_dikenal: 1 } })).status, 422);
  const pre = await ok('GET', `/icu/kunjungan/${ids.kIcu}/skor/prefill?jenis=SOFA`);
  assert.equal(pre.input.norepinefrin, 0.2);
  assert.equal(pre.input.dukungan_napas, true);
  assert.equal(pre.hasil.rincian.kardiovaskular.skor, 4);
  const preA = await ok('GET', `/icu/kunjungan/${ids.kIcu}/skor/prefill?jenis=APACHE_II`);
  assert.equal(preA.input.umur >= 60, true);
  const simpan = await ok('POST', `/icu/kunjungan/${ids.kIcu}/skor`, { jenis: 'APACHE_II', input: { ...preA.input, kategori_diagnosis: 'NO_SEPSIS', penyakit_kronis: false } });
  assert.equal(simpan.jenis, 'APACHE_II');
  assert.ok(Number(simpan.prediksi_mortalitas) > 0);
  const daftarSkor = await ok('GET', `/icu/kunjungan/${ids.kIcu}/skor`);
  assert.equal(daftarSkor.length, 1);
  await ok('DELETE', `/icu/observasi/${obs.id}`, { alasan: 'Uji hapus' });
  assert.equal((await queryOne('SELECT deleted_at FROM tanda_vital WHERE id = ?', [obs.tanda_vital_id])).deleted_at !== null, true);
});

test('E2E RRT: NEWS2 ≥ 7 di bangsal → aktivasi otomatis (tanpa ganda) → terima → tiba → selesai; code blue manual', opts, async () => {
  await siap();
  assert.equal((await api('GET', '/rrt/aktif', null, 'kasir')).status, 403);
  const ttvTinggi = { respirasi: 28, spo2: 90, sistolik: 88, diastolik: 50, nadi: 132, suhu: 39.4, kesadaran: 'VERBAL' };
  await ok('POST', `/rme/kunjungan/${ids.kWard}/ttv`, ttvTinggi);
  let akt = null;
  for (let i = 0; i < 40 && !akt; i++) {
    await new Promise((r) => setTimeout(r, 100));
    akt = (await ok('GET', '/rrt/aktif')).find((a) => a.kunjungan_id === ids.kWard);
  }
  assert.ok(akt, 'aktivasi RRT otomatis dibuat');
  assert.equal(akt.pemicu, 'NEWS2');
  assert.equal(akt.jenis, 'RRT');
  assert.ok(akt.skor_news2 >= 7);
  // TTV tinggi berikutnya tidak membuat aktivasi ganda.
  await ok('POST', `/rme/kunjungan/${ids.kWard}/ttv`, ttvTinggi);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal((await ok('GET', '/rrt/aktif')).filter((a) => a.kunjungan_id === ids.kWard).length, 1);
  // Pasien ICU tidak memicu RRT otomatis.
  await ok('POST', `/rme/kunjungan/${ids.kIcu}/ttv`, ttvTinggi);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal((await ok('GET', '/rrt/aktif')).filter((a) => a.kunjungan_id === ids.kIcu).length, 0);

  // Perawat (rrt.aktifkan, tanpa rrt.respon) tidak bisa mencatat respons tim.
  assert.equal((await api('POST', `/rrt/${akt.id}/terima`, {}, 'perawat')).status, 403);
  await ok('POST', `/rrt/${akt.id}/terima`);
  assert.equal((await api('POST', `/rrt/${akt.id}/terima`)).status, 409);
  await ok('POST', `/rrt/${akt.id}/tiba`);
  assert.equal((await api('POST', `/rrt/${akt.id}/selesai`, { hasil: 'PINDAH_ICU' })).status, 422, 'anggota tim wajib');
  const selesai = await ok('POST', `/rrt/${akt.id}/selesai`, { hasil: 'PINDAH_ICU', anggota_tim: ['dr. Andi (ketua)', 'Ns. Dewi'], tindakan: 'O2 NRM, bolus cairan 500 mL, kultur darah' });
  assert.equal(selesai.status, 'SELESAI');
  assert.deepEqual(selesai.anggota_tim, ['dr. Andi (ketua)', 'Ns. Dewi']);
  assert.equal((await api('POST', `/rrt/${akt.id}/batal`, { alasan: 'coba batal' })).status, 409);

  // Code blue manual (non-pasien, lokasi bebas) oleh perawat → batal (alarm palsu)
  assert.equal((await api('POST', '/rrt', { jenis: 'CODE_BLUE' }, 'perawat')).status, 422);
  const cb = await ok('POST', '/rrt', { jenis: 'CODE_BLUE', lokasi: `Lobi utama ${RUN}`, keterangan: 'Pengunjung pingsan' }, 'perawat');
  assert.equal(cb.pemicu, 'MANUAL');
  assert.equal(cb.diaktifkan_oleh, ids.perawat);
  const batal = await ok('POST', `/rrt/${cb.id}/batal`, { alasan: 'Pasien sadar, tidak henti jantung' }, 'perawat');
  assert.equal(batal.status, 'BATAL');
  const lap = await ok('GET', `/rrt/laporan?dari=${formatDate()}&sampai=${formatDate()}`);
  assert.ok(lap.ringkasan.total >= 2);
  assert.ok(lap.ringkasan.otomatis_news2 >= 1);
});

test('E2E IGD: waktu tiba saat daftar → door-to-triage/doctor → keputusan rawat → kinerja & INM', opts, async () => {
  await siap();
  const tiba = formatDateTime(new Date(Date.now() - 20 * 60_000));
  assert.equal((await api('POST', '/kunjungan', { pasien_id: ids.pIgd, jenis: 'RJ', unit_id: ids.igd, dokter_id: ids.dokter, penjamin_id: ids.penjamin, waktu_tiba: tiba })).status, 422, 'waktu tiba hanya IGD');
  const k = await ok('POST', '/kunjungan', { pasien_id: ids.pIgd, jenis: 'IGD', unit_id: ids.igd, penjamin_id: ids.penjamin, keluhan_utama: 'Sesak napas', waktu_tiba: tiba });
  ids.kIgd = k.id;
  assert.equal((await queryOne('SELECT waktu_tiba FROM kunjungan WHERE id = ?', [k.id])).waktu_tiba, tiba);
  await ok('POST', `/rme/kunjungan/${k.id}/triase`, { level: 2, keluhan: 'Sesak napas berat', waktu: formatDateTime(new Date(Date.now() - 17 * 60_000)) });
  let w = await ok('GET', `/igd/kunjungan/${k.id}/waktu`);
  assert.ok(Math.abs(w.door_to_triage - 3) <= 0.2, `door-to-triage ${w.door_to_triage}`);
  // Waktu tiba setelah triase ditolak.
  assert.equal((await api('PATCH', `/igd/kunjungan/${k.id}/waktu`, { waktu_tiba: formatDateTime(new Date(Date.now() - 5 * 60_000)), alasan: 'koreksi' })).status, 422);
  assert.equal((await api('PATCH', `/igd/kunjungan/${k.id}/waktu`, { waktu_dokter_at: formatDateTime(new Date(Date.now() - 16 * 60_000)) }, 'kasir')).status, 403);
  w = await ok('PATCH', `/igd/kunjungan/${k.id}/waktu`, { waktu_dokter_at: formatDateTime(new Date(Date.now() - 16 * 60_000)), dokter_pertama_id: ids.dokter });
  assert.ok(Math.abs(w.door_to_doctor - 4) <= 0.2);
  assert.equal(w.sumber_dokter, 'DOKTER');
  // Koreksi waktu yang sudah tercatat wajib beralasan.
  assert.equal((await api('PATCH', `/igd/kunjungan/${k.id}/waktu`, { waktu_dokter_at: formatDateTime(new Date(Date.now() - 15 * 60_000)) })).status, 422);
  assert.equal((await api('POST', `/igd/kunjungan/${k.id}/dokter-tiba`)).status, 422, 'akun admin tanpa nakes');
  await ok('POST', `/igd/kunjungan/${k.id}/keputusan-rawat`, {});
  assert.equal((await api('POST', `/igd/kunjungan/${k.id}/keputusan-rawat`, {})).status, 409);
  w = await ok('GET', `/igd/kunjungan/${k.id}/waktu`);
  assert.ok(w.boarding_berjalan !== null);
  const kin = await ok('GET', `/igd/kinerja?dari=${formatDate()}&sampai=${formatDate()}&unit_id=${ids.igd}`);
  assert.equal(kin.ringkasan.jumlah, 1);
  assert.equal(kin.ringkasan.door_to_doctor.persen_patuh, 100);
  assert.equal(kin.per_triase[0].level, 2);
  assert.equal((await api('GET', '/igd/kinerja', null, 'kasir')).status, 403);
  const { AUTO } = await import('../src/modules/mutu/inm-auto.js');
  const besok = formatDate(new Date(Date.now() + 86_400_000));
  const inm = await AUTO.RESPON_IGD({ dari: formatDate(), sampai: besok, unitId: ids.igd });
  assert.deepEqual(inm, { numerator: 1, denominator: 1 });
  const los = await AUTO.LOS_IGD({ dari: formatDate(), sampai: besok, unitId: ids.igd });
  assert.equal(los.denominator, 0, 'belum keluar IGD');
});

test('E2E OK: checklist pra-operasi & serah terima, paket CSSD → recall menunjukkan pasien, utilisasi', opts, async () => {
  await siap();
  const tgl = formatDate();
  const j = await ok('POST', '/kamar-operasi/jadwal', { kunjungan_id: ids.kWard, tanggal_operasi: tgl, jam_mulai: '07:30', durasi_menit: 90, ruang_ok: ids.ok, jenis_tindakan: 'Laparotomi eksplorasi', dokter_operator_id: ids.dokter });
  ids.jadwal = j.id;
  const def = await ok('GET', '/kamar-operasi/pra-operasi-definisi');
  const semua = Object.fromEntries(def.map((d) => [d.key, true]));
  let r = await api('PUT', `/kamar-operasi/jadwal/${j.id}/pra-operasi`, { items: { identitas: true }, selesai: true });
  assert.equal(r.status, 400);
  r = await api('PUT', `/kamar-operasi/jadwal/${j.id}/pra-operasi`, { items: semua, selesai: true });
  assert.equal(r.status, 422, 'waktu puasa wajib');
  assert.equal((await api('PUT', `/kamar-operasi/jadwal/${j.id}/pra-operasi`, { items: semua, selesai: true, puasa_mulai: jamLalu(8) }, 'kasir')).status, 403);
  const pra = await ok('PUT', `/kamar-operasi/jadwal/${j.id}/pra-operasi`, { items: semua, selesai: true, puasa_mulai: jamLalu(8), catatan: 'Puasa sejak 00.00' });
  assert.equal(pra.status, 'SIAP');
  assert.ok(pra.otomatis.ttv_terakhir, 'TTV terakhir ditampilkan');
  r = await api('POST', `/kamar-operasi/jadwal/${j.id}/pra-operasi/terima`, {});
  assert.equal(r.status, 409, 'penerima = penyiap ditolak');
  assert.match(r.json.error.message, /berbeda/);
  const terima = await ok('POST', `/kamar-operasi/jadwal/${j.id}/pra-operasi/terima`, {}, 'perawat');
  assert.equal(terima.status, 'DITERIMA');
  assert.ok(terima.masuk_ok_at);
  assert.equal((await api('PUT', `/kamar-operasi/jadwal/${j.id}/pra-operasi`, { items: semua, selesai: true, puasa_mulai: jamLalu(8) })).status, 409, 'terkunci setelah serah terima');

  // CSSD: set, mesin, load dirilis, paket steril & paket kedaluwarsa
  ids.setId = (await query("INSERT INTO cssd_set (kode, nama, metode_default) VALUES (?, 'Set Laparotomi Uji', 'UAP')", [`${RUN}-SET`])).insertId;
  ids.mesinId = (await query("INSERT INTO cssd_mesin (kode, nama, metode) VALUES (?, 'Autoclave Uji', 'UAP')", [`${RUN}AC`])).insertId;
  ids.loadId = (await query("INSERT INTO cssd_load (no_load, mesin_id, tanggal, siklus_ke, metode, status, mulai_at, selesai_at, ik_eksternal, ik_internal) VALUES (?, ?, CURDATE(), 1, 'UAP', 'DIRILIS', NOW(), NOW(), 'LULUS', 'LULUS')", [`${RUN}-L1`, ids.mesinId])).insertId;
  const paket = async (no, exp, status = 'DIDISTRIBUSIKAN') => (await query('INSERT INTO cssd_paket (no_paket, set_id, status, load_id, tgl_steril, kedaluwarsa) VALUES (?, ?, ?, ?, NOW(), ?)', [no, ids.setId, status, ids.loadId, exp])).insertId;
  await paket(`${RUN}P1`, formatDate(new Date(Date.now() + 30 * 86_400_000)));
  await paket(`${RUN}P2`, formatDate(new Date(Date.now() - 86_400_000)));
  assert.equal((await api('POST', `/kamar-operasi/jadwal/${j.id}/paket-steril`, { no_paket: `${RUN}P2` })).status, 409, 'paket kedaluwarsa ditolak');
  assert.equal((await api('POST', `/kamar-operasi/jadwal/${j.id}/paket-steril`, { no_paket: `${RUN}XX` })).status, 409);
  const pakai = await ok('POST', `/kamar-operasi/jadwal/${j.id}/paket-steril`, { no_paket: `${RUN}p1` });
  assert.equal(pakai.no_load, `${RUN}-L1`);
  // Paket yang sama tidak boleh dipakai untuk pasien lain.
  const j2 = await ok('POST', '/kamar-operasi/jadwal', { kunjungan_id: ids.kIcu, tanggal_operasi: tgl, jam_mulai: '13:00', durasi_menit: 60, ruang_ok: ids.ok, jenis_tindakan: 'Trakeostomi', dokter_operator_id: ids.dokter });
  ids.jadwal2 = j2.id;
  r = await api('POST', `/kamar-operasi/jadwal/${j2.id}/paket-steril`, { no_paket: `${RUN}P1` });
  assert.equal(r.status, 409);
  assert.match(r.json.error.message, /satu pasien/);
  const tel = await ok('GET', `/kamar-operasi/paket-steril/telusur?load_id=${ids.loadId}`);
  assert.equal(tel.length, 1);
  assert.equal(tel[0].pasien_id, ids.pWard);
  // Recall load (indikator biologis gagal) → recall CSSD menampilkan pasien terdampak.
  const cssd = await import('../src/modules/cssd/cssd.service.js');
  const admin = await queryOne("SELECT id FROM pengguna WHERE username = 'admin'");
  const rc = await cssd.recallManual(ids.loadId, 'Uji ketertelusuran recall', { id: admin.id });
  const det = await ok('GET', `/cssd/recall/${rc.id}`);
  assert.equal(det.pasien_terdampak.length, 1);
  assert.equal(det.pasien_terdampak[0].kodebooking, j.kodebooking);
  // Setelah recall, paket di load itu tidak bisa dipakai lagi.
  await paket(`${RUN}P3`, formatDate(new Date(Date.now() + 30 * 86_400_000)));
  await query("UPDATE cssd_load SET status = 'RECALL' WHERE id = ?", [ids.loadId]);
  assert.equal((await api('POST', `/kamar-operasi/jadwal/${j2.id}/paket-steril`, { no_paket: `${RUN}P3` })).status, 409);
  // Batalkan pindaian (operasi belum selesai) wajib beralasan.
  assert.equal((await api('DELETE', `/kamar-operasi/paket-steril/${pakai.id}`, {})).status, 422);

  // Utilisasi
  const u = await ok('GET', `/kamar-operasi/utilisasi?dari=${tgl}&sampai=${tgl}&ruang_ok=${ids.ok}`);
  assert.equal(u.ringkasan.dijadwalkan, 2);
  assert.equal(u.per_ruang.length, 1);
  assert.equal((await api('GET', `/kamar-operasi/utilisasi?dari=${tgl}&sampai=${tgl}&jam_buka=7`)).status, 422);
  // Keluar OK hanya setelah operasi selesai.
  assert.equal((await api('POST', `/kamar-operasi/jadwal/${j.id}/keluar-ok`, {})).status, 409);
});
