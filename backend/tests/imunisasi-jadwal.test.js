/**
 * Uji MESIN JADWAL IMUNISASI (murni, tanpa DB) — modules/imunisasi/jadwal.engine.js.
 * Jadwal bawaan = KMK HK.01.07/MENKES/1098/2024 (seed migrasi 807).
 *   node --test tests/imunisasi-jadwal.test.js
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hitungJadwal, pilihPengingat, tambahBulan, keHari, dariHari, usiaBulan, labelUsia, slotBerlaku, JADWAL_BAWAAN, STATUS } from '../src/modules/imunisasi/jadwal.engine.js';
import { cekKlasifikasiKipi, ringkasKipi } from '../src/modules/imunisasi/kipi.rules.js';

const LAHIR = '2026-01-15';
const tgl = (bulan, hari = 0, dasar = LAHIR) => dariHari(keHari(tambahBulan(dasar, bulan)) + hari);
const item = (h, kode) => h.items.find((i) => i.kode === kode);
const d = (vaksin_kode, dosis_ke, tanggal, id) => ({ vaksin_kode, dosis_ke, tanggal, id: id ?? `${vaksin_kode}${dosis_ke}`, sumber: 'RS' });

/** Semua dosis DASAR tepat pada usia rekomendasi. */
const dasarTepat = () => [
  d('HB0', 1, LAHIR),
  d('BCG', 1, tgl(1)),
  d('OPV', 1, tgl(1)),
  d('OPV', 2, tgl(2)),
  d('OPV', 3, tgl(3)),
  d('OPV', 4, tgl(4)),
  d('DPTHB', 1, tgl(2)),
  d('DPTHB', 2, tgl(3)),
  d('DPTHB', 3, tgl(4)),
  d('PCV', 1, tgl(2)),
  d('PCV', 2, tgl(3)),
  d('ROTA', 1, tgl(2)),
  d('ROTA', 2, tgl(3)),
  d('ROTA', 3, tgl(4)),
  d('IPV', 1, tgl(4)),
  d('IPV', 2, tgl(9)),
  d('MR', 1, tgl(9)),
];

test('Tanggal kalender: tambah bulan dipangkas ke akhir bulan, usia bulan, label', () => {
  assert.equal(tambahBulan('2025-01-31', 1), '2025-02-28');
  assert.equal(tambahBulan('2024-01-31', 1), '2024-02-29');
  assert.equal(tambahBulan('2026-11-15', 2), '2027-01-15');
  assert.equal(tambahBulan('2026-03-31', -1), '2026-02-28');
  assert.equal(usiaBulan('2026-01-31', '2026-02-28'), 1, 'konsisten dengan tambahBulan (31 Jan + 1 bln = 28 Feb)');
  assert.equal(usiaBulan('2026-01-31', '2026-02-27'), 0);
  assert.equal(usiaBulan('2026-01-15', '2026-03-15'), 2);
  assert.equal(usiaBulan('2026-01-15', '2026-03-14'), 1);
  assert.equal(labelUsia(0), 'Lahir');
  assert.equal(labelUsia(18), '18 bulan');
  assert.equal(labelUsia(84), '7 tahun');
});

test('Bayi baru lahir: HB0 jatuh tempo (< 24 jam), BCG/bOPV 1 akan datang usia 1 bulan, IDL dalam proses', () => {
  const h = hitungJadwal({ tanggalLahir: LAHIR, jenisKelamin: 'L', dosis: [], hariIni: LAHIR });
  assert.equal(item(h, 'HB0-1').status, STATUS.JATUH_TEMPO);
  assert.equal(item(h, 'HB0-1').dapat_diberi_sekarang, true);
  assert.equal(item(h, 'BCG-1').status, STATUS.AKAN_DATANG);
  assert.equal(item(h, 'BCG-1').tgl_jatuh_tempo, '2026-02-15');
  assert.equal(item(h, 'OPV-1').tgl_paling_awal, LAHIR, 'bOPV 1 boleh diberikan saat lahir');
  assert.equal(item(h, 'DPTHB-1').tgl_jatuh_tempo, '2026-03-15');
  assert.equal(item(h, 'DPTHB-2').tgl_jatuh_tempo, '2026-04-15', 'proyeksi: 3 bulan (≥ DPT1 + 28 hari)');
  assert.equal(item(h, 'MR-1').tgl_jatuh_tempo, '2026-10-15');
  assert.equal(item(h, 'DPTHB-4').tgl_jatuh_tempo, '2027-07-15', 'lanjutan 18 bulan');
  assert.equal(h.idl.status, 'DALAM_PROSES');
  assert.equal(h.baduta.status, 'DALAM_PROSES');
  // JE (endemis), HPV (perempuan), IDAI: tidak termasuk secara bawaan
  assert.equal(item(h, 'JE-1'), undefined);
  assert.equal(item(h, 'HPV-1'), undefined);
  assert.equal(item(h, 'INF-1'), undefined);
  assert.ok(item(h, 'MR-3'), 'BIAS tampil bawaan');
  assert.equal(h.anak, true);
});

test('HB0 lewat batas 7 hari → LEWAT_USIA (tidak dapat dikejar), tidak memblokir apa pun', () => {
  const h = hitungJadwal({ tanggalLahir: LAHIR, dosis: [], hariIni: dariHari(keHari(LAHIR) + 10) });
  assert.equal(item(h, 'HB0-1').status, STATUS.LEWAT_USIA);
  assert.equal(h.idl.kurang.some((k) => k.kode === 'HB0-1' && k.status === STATUS.LEWAT_USIA), true);
});

test('Semua dosis dasar tepat waktu → IDL LENGKAP; PCV 3 jatuh tempo usia 12 bulan', () => {
  const h = hitungJadwal({ tanggalLahir: LAHIR, dosis: dasarTepat(), hariIni: tgl(12, 5) });
  assert.equal(h.idl.status, 'LENGKAP', JSON.stringify(h.idl.kurang));
  assert.equal(h.idl.tanggal_lengkap, tgl(9));
  assert.equal(h.dosis_tidak_sah.length, 0);
  for (const it of h.items.filter((x) => x.kelompok === 'DASAR')) {
    assert.equal(it.status, STATUS.SELESAI, it.kode);
    assert.equal(it.pemberian.tepat_waktu, true, it.kode);
  }
  assert.equal(item(h, 'PCV-3').status, STATUS.JATUH_TEMPO);
  assert.equal(item(h, 'DPTHB-4').status, STATUS.AKAN_DATANG);
  assert.equal(h.baduta.status, 'DALAM_PROSES');
  // Lengkapi baduta → BADUTA LENGKAP
  const semua = [...dasarTepat(), d('PCV', 3, tgl(12)), d('DPTHB', 4, tgl(18)), d('MR', 2, tgl(18))];
  const h2 = hitungJadwal({ tanggalLahir: LAHIR, dosis: semua, hariIni: tgl(25) });
  assert.equal(h2.baduta.status, 'LENGKAP');
  assert.equal(h2.idl.status, 'LENGKAP');
});

test('IDL: lengkap setelah usia 12 bulan → LENGKAP_TERLAMBAT; kurang setelah 12 bulan → BELUM_LENGKAP', () => {
  const dosis = dasarTepat().map((x) => (x.vaksin_kode === 'MR' ? { ...x, tanggal: tgl(13) } : x));
  assert.equal(hitungJadwal({ tanggalLahir: LAHIR, dosis, hariIni: tgl(14) }).idl.status, 'LENGKAP_TERLAMBAT');
  const kurang = dasarTepat().filter((x) => x.vaksin_kode !== 'MR');
  const h = hitungJadwal({ tanggalLahir: LAHIR, dosis: kurang, hariIni: tgl(14) });
  assert.equal(h.idl.status, 'BELUM_LENGKAP');
  assert.deepEqual(h.idl.kurang.map((k) => k.kode), ['MR-1']);
  assert.equal(item(h, 'MR-1').status, STATUS.TERLAMBAT);
  assert.equal(item(h, 'MR-1').dapat_diberi_sekarang, true);
});

test('Dosis terlalu dini (usia < minimal) → tidak sah, slot terbuka, perlu diulang ≥ interval dari dosis tidak sah', () => {
  const dosis = [d('HB0', 1, LAHIR), d('DPTHB', 1, tgl(0, 30))]; // 30 hari < minimal 42 hari
  const h = hitungJadwal({ tanggalLahir: LAHIR, dosis, hariIni: tgl(0, 50) });
  assert.equal(h.dosis_tidak_sah.length, 1);
  assert.match(h.dosis_tidak_sah[0].alasan[0], /terlalu dini.*minimal 42 hari/);
  const it = item(h, 'DPTHB-1');
  assert.notEqual(it.status, STATUS.SELESAI);
  assert.equal(it.perlu_ulang, true);
  assert.equal(it.dosis_tidak_sah.length, 1);
  // paling cepat = max(lahir+42, dosis tidak sah + 28) = hari ke-58
  assert.equal(it.tgl_paling_awal, dariHari(keHari(LAHIR) + 58));
});

test('Interval terlalu pendek → dosis berikutnya tidak sah', () => {
  const dosis = [d('DPTHB', 1, tgl(2)), d('DPTHB', 2, dariHari(keHari(tgl(2)) + 14))];
  const h = hitungJadwal({ tanggalLahir: LAHIR, dosis, hariIni: tgl(3) });
  assert.equal(item(h, 'DPTHB-1').status, STATUS.SELESAI);
  assert.notEqual(item(h, 'DPTHB-2').status, STATUS.SELESAI);
  assert.match(h.dosis_tidak_sah[0].alasan[0], /Jarak dari DPT-HB-Hib 1 14 hari, minimal 28 hari/);
});

test('Imunisasi kejar: anak 8 bulan baru dapat HB0 & BCG → DPT 1 terlambat & dapat diberi sekarang; DPT 2/3 menunggu (+28, +56 hari)', () => {
  const hariIni = tgl(8);
  const h = hitungJadwal({ tanggalLahir: LAHIR, dosis: [d('HB0', 1, LAHIR), d('BCG', 1, tgl(1))], hariIni });
  const d1 = item(h, 'DPTHB-1');
  const d2 = item(h, 'DPTHB-2');
  const d3 = item(h, 'DPTHB-3');
  assert.equal(d1.status, STATUS.TERLAMBAT);
  assert.equal(d1.dapat_diberi_sekarang, true);
  assert.equal(d1.kejar, true);
  assert.equal(d2.status, STATUS.TERLAMBAT);
  assert.equal(d2.dapat_diberi_sekarang, false);
  assert.equal(d2.menunggu_dosis_sebelumnya, true);
  assert.equal(d2.tgl_paling_awal, dariHari(keHari(hariIni) + 28));
  assert.equal(d3.tgl_paling_awal, dariHari(keHari(hariIni) + 56));
  // Rotavirus: 8 bln + 56 hari < 365 hari → masih bisa dikejar
  assert.equal(item(h, 'ROTA-3').status, STATUS.TERLAMBAT);
  const sekarang = h.kejar.filter((k) => k.dapat_diberi_sekarang).map((k) => k.kode);
  for (const k of ['DPTHB-1', 'PCV-1', 'ROTA-1', 'OPV-1', 'IPV-1']) assert.ok(sekarang.includes(k), k);
  assert.ok(!sekarang.includes('DPTHB-2'));
  // MR 1 belum waktunya (9 bulan) → akan datang, tidak termasuk kejar
  assert.equal(item(h, 'MR-1').status, STATUS.AKAN_DATANG);
});

test('Kejar mendekati batas usia: rotavirus yang tidak cukup waktu → LEWAT_USIA', () => {
  const h = hitungJadwal({ tanggalLahir: LAHIR, dosis: [], hariIni: tgl(11) });
  assert.equal(item(h, 'ROTA-1').status, STATUS.TERLAMBAT);
  assert.equal(item(h, 'ROTA-3').status, STATUS.LEWAT_USIA, 'proyeksi dosis 3 > 365 hari');
  const h2 = hitungJadwal({ tanggalLahir: LAHIR, dosis: [], hariIni: tgl(13) });
  assert.equal(item(h2, 'ROTA-1').status, STATUS.LEWAT_USIA);
});

test('Dosis lebih tinggi tercatat tanpa dosis sebelumnya → TIDAK_TERCATAT (verifikasi buku KIA)', () => {
  const h = hitungJadwal({ tanggalLahir: LAHIR, dosis: [d('DPTHB', 2, tgl(3))], hariIni: tgl(3, 5) });
  assert.equal(item(h, 'DPTHB-1').status, STATUS.TIDAK_TERCATAT);
  assert.equal(item(h, 'DPTHB-2').status, STATUS.SELESAI);
  assert.equal(item(h, 'DPTHB-3').tgl_paling_awal, dariHari(keHari(tgl(3)) + 28));
});

test('Vaksin hidup parenteral berjarak < 28 hari (MR lalu JE 10 hari kemudian) → JE tidak sah', () => {
  const h = hitungJadwal({
    tanggalLahir: LAHIR,
    dosis: [d('MR', 1, tgl(9)), d('JE', 1, dariHari(keHari(tgl(9)) + 10))],
    pengaturan: { je_endemis: true },
    hariIni: tgl(10),
  });
  assert.equal(item(h, 'MR-1').status, STATUS.SELESAI);
  assert.notEqual(item(h, 'JE-1').status, STATUS.SELESAI);
  assert.match(h.dosis_tidak_sah[0].alasan.join(' '), /Vaksin hidup MR.*10 hari/);
  // Hari yang sama → sah
  const h2 = hitungJadwal({ tanggalLahir: LAHIR, dosis: [d('MR', 1, tgl(10)), d('JE', 1, tgl(10))], pengaturan: { je_endemis: true }, hariIni: tgl(10, 1) });
  assert.equal(item(h2, 'JE-1').status, STATUS.SELESAI);
});

test('Pengaturan: JE endemis, IDAI opsional, BIAS; HPV hanya perempuan; antigen yang pernah diberi tetap tampil', () => {
  const p = (pengaturan, jenisKelamin = 'L', dosis = []) => hitungJadwal({ tanggalLahir: LAHIR, jenisKelamin, dosis, pengaturan, hariIni: tgl(1) });
  assert.ok(item(p({ je_endemis: true }), 'JE-1'));
  assert.ok(item(p({ sertakan_idai: true }), 'INF-1'));
  assert.equal(item(p({ sertakan_idai: true }), 'INF-1').kategori, 'IDAI_OPSIONAL');
  assert.equal(item(p({ sertakan_bias: false }), 'MR-3'), undefined);
  assert.ok(item(p({}, 'P'), 'HPV-1'));
  assert.equal(item(p({}, 'L'), 'HPV-1'), undefined);
  assert.ok(item(p({}, 'L', [d('JE', 1, tgl(0, 20))]), 'JE-1'), 'JE pernah diberikan → tampil walau bukan endemis');
  // IDAI tidak pernah masuk IDL
  const h = hitungJadwal({ tanggalLahir: LAHIR, dosis: dasarTepat(), pengaturan: { sertakan_idai: true }, hariIni: tgl(12, 1) });
  assert.equal(h.idl.status, 'LENGKAP');
  // Slot nonaktif disaring
  const jadwal = JADWAL_BAWAAN.map((j) => (j.kode === 'BCG-1' ? { ...j, aktif: 0 } : j));
  assert.equal(slotBerlaku(jadwal, { jenisKelamin: 'L' }).some((j) => j.kode === 'BCG-1'), false);
});

test('Dosis di luar jadwal anak (rabies) & usia ≥ 18 tahun', () => {
  const h = hitungJadwal({ tanggalLahir: LAHIR, dosis: [d('VAR', 1, tgl(2))], hariIni: tgl(3) });
  assert.equal(h.di_luar_jadwal.length, 1);
  const dewasa = hitungJadwal({ tanggalLahir: '1990-05-01', dosis: [], hariIni: '2026-11-26' });
  assert.equal(dewasa.anak, false);
});

test('Pengingat: H-3 jatuh tempo dikelompokkan per tanggal; terlambat sekali per batas, maks 60 hari', () => {
  // 3 hari sebelum usia 2 bulan; dosis usia 1 bulan sudah lengkap
  const dosis = [d('HB0', 1, LAHIR), d('BCG', 1, tgl(1)), d('OPV', 1, tgl(1))];
  const hariIni = dariHari(keHari(tgl(2)) - 3);
  const h = hitungJadwal({ tanggalLahir: LAHIR, dosis, hariIni });
  const p = pilihPengingat(h, { hariIni, hariSebelum: 3 });
  assert.equal(p.length, 1);
  assert.equal(p[0].jenis, 'JATUH_TEMPO');
  assert.equal(p[0].tanggal, tgl(2));
  assert.deepEqual([...p[0].label].sort(), ['DPT-HB-Hib 1', 'PCV 1', 'Rotavirus 1', 'bOPV 2'].sort());
  assert.equal(pilihPengingat(h, { hariIni, hariSebelum: 2 }).length, 0, 'di luar H-2');
  // Terlambat: lewat jendela 10 hari → 1 grup TERLAMBAT; 90 hari → tidak lagi
  const h2 = hitungJadwal({ tanggalLahir: LAHIR, dosis, hariIni: tgl(3, 10) });
  const t = pilihPengingat(h2, { hariIni: tgl(3, 10) }).filter((g) => g.jenis === 'TERLAMBAT');
  assert.ok(t.length >= 1);
  assert.ok(t.some((g) => g.label.includes('DPT-HB-Hib 1')));
  assert.equal(pilihPengingat(h2, { hariIni: tgl(3, 10), terlambat: false }).filter((g) => g.jenis === 'TERLAMBAT').length, 0);
  const h3 = hitungJadwal({ tanggalLahir: LAHIR, dosis, hariIni: tgl(6) });
  assert.equal(pilihPengingat(h3, { hariIni: tgl(6) }).filter((g) => g.jenis === 'TERLAMBAT' && g.label.includes('DPT-HB-Hib 1')).length, 0);
});

test('KIPI: aturan klasifikasi serius & ringkasan teks', () => {
  assert.equal(cekKlasifikasiKipi({ klasifikasi: 'NON_SERIUS', kriteria_serius: [], outcome: 'SEMBUH' }), null);
  assert.match(cekKlasifikasiKipi({ klasifikasi: 'NON_SERIUS', kriteria_serius: ['RAWAT_INAP'] }), /harus SERIUS/);
  assert.match(cekKlasifikasiKipi({ klasifikasi: 'SERIUS', kriteria_serius: [] }), /minimal satu kriteria/);
  assert.match(cekKlasifikasiKipi({ klasifikasi: 'SERIUS', kriteria_serius: ['RAWAT_INAP'], outcome: 'MENINGGAL' }), /Meninggal/);
  assert.equal(ringkasKipi({ klasifikasi: 'NON_SERIUS', gejala: ['DEMAM', 'LAINNYA'], gejala_lain: 'rewel' }), 'KIPI non-serius: Demam, rewel');
});
