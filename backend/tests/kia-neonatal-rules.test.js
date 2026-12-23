/**
 * Uji fungsi MURNI bayi baru lahir (modules/kia-neonatal/bbl.rules.js) — tanpa DB.
 *   node --test tests/kia-neonatal-rules.test.js
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ballardKeGestasi, evaluasiPjb, hitungBallard, ITEM_BALLARD, kelayakanRop, knKe, perkiraanKramer, ringkasanBayi, statusJendela,
  tambahJam, tandaBahayaOtomatis, umurHari, umurJam, waktuLahir,
} from '../src/modules/kia-neonatal/bbl.rules.js';

test('umur jam/hari & waktu lahir', () => {
  assert.equal(umurJam('2026-11-01 08:00:00', '2026-11-02 07:59:00'), 23);
  assert.equal(umurJam('2026-11-01 08:00:00', '2026-11-02 08:00:00'), 24);
  assert.equal(umurHari('2026-11-01 08:00:00', '2026-11-04 07:00:00'), 2);
  assert.equal(umurJam('2026-11-01 08:00', 'bukan waktu'), null);
  assert.equal(umurJam('2026-11-02 08:00:00', '2026-11-01 08:00:00'), -24);
  assert.equal(tambahJam('2026-12-31 20:00:00', 6), '2027-01-01 02:00:00');
  assert.deepEqual(waktuLahir('2026-11-01', '07:15:00'), { waktu: '2026-11-01 07:15:00', jamDiketahui: true });
  assert.deepEqual(waktuLahir('2026-11-01', null), { waktu: '2026-11-01 00:00:00', jamDiketahui: false });
  assert.deepEqual(waktuLahir(null, null), { waktu: null, jamDiketahui: false });
});

test('PJB oksimetri: lulus / ulang / gagal (≤ 3 percobaan)', () => {
  assert.equal(evaluasiPjb({ tangan: 98, kaki: 97 }).hasil, 'LULUS');
  assert.equal(evaluasiPjb({ tangan: 95, kaki: 92 }).hasil, 'LULUS'); // ≥95 di satu lokasi & selisih 3
  assert.equal(evaluasiPjb({ tangan: 96, kaki: 92 }).hasil, 'ULANG'); // selisih 4
  assert.equal(evaluasiPjb({ tangan: 93, kaki: 94 }).hasil, 'ULANG'); // keduanya 90–94
  assert.equal(evaluasiPjb({ tangan: 89, kaki: 99 }).hasil, 'GAGAL'); // < 90
  assert.equal(evaluasiPjb({ tangan: 93, kaki: 94, percobaan: 2 }).hasil, 'ULANG');
  const ke3 = evaluasiPjb({ tangan: 93, kaki: 94, percobaan: 3 });
  assert.equal(ke3.hasil, 'GAGAL');
  assert.equal(ke3.hasilSkrining, 'TIDAK_NORMAL');
  assert.equal(evaluasiPjb({ tangan: 96, kaki: 92 }).selisih, 4);
  assert.equal(evaluasiPjb({ tangan: 98, kaki: 97 }).hasilSkrining, 'NORMAL');
  assert.equal(evaluasiPjb({ tangan: null, kaki: 97 }), null);
  assert.equal(evaluasiPjb({ tangan: 101, kaki: 97 }), null);
});

test('jendela KN (Permenkes 21/2021 Ps. 21): KN1 6 jam–2 hari, KN2 3–7, KN3 8–28', () => {
  assert.equal(knKe(5), null);
  assert.equal(knKe(6), 1);
  assert.equal(knKe(71), 1);
  assert.equal(knKe(72), 2);
  assert.equal(knKe(7 * 24 + 23), 2);
  assert.equal(knKe(8 * 24), 3);
  assert.equal(knKe(28 * 24 + 23), 3);
  assert.equal(knKe(29 * 24), null);
  assert.equal(knKe(null), null);
});

test('Ballard → usia gestasi & validasi butir', () => {
  assert.equal(ballardKeGestasi(-10), 20);
  assert.equal(ballardKeGestasi(0), 24);
  assert.equal(ballardKeGestasi(35), 38);
  assert.equal(ballardKeGestasi(40), 40);
  assert.equal(ballardKeGestasi(50), 44);
  assert.equal(ballardKeGestasi(37), 38.8);
  const semua3 = Object.fromEntries(ITEM_BALLARD.map((i) => [i.key, 3]));
  const h = hitungBallard(semua3);
  assert.equal(h.lengkap, true);
  assert.equal(h.total, 36);
  assert.equal(h.neuromuskular, 18);
  assert.equal(h.gestasi, 38.4);
  const kurang = hitungBallard({ ...semua3, kulit: undefined });
  assert.equal(kurang.lengkap, false);
  assert.equal(kurang.gestasi, null);
  const salah = hitungBallard({ ...semua3, rekoil_lengan: -1, postur: -1 });
  assert.ok(salah.galat.rekoil_lengan && salah.galat.postur);
  assert.equal(salah.lengkap, false);
  const minimal = hitungBallard(Object.fromEntries(ITEM_BALLARD.map((i) => [i.key, i.min])));
  assert.equal(minimal.total, -12);
  assert.equal(minimal.gestasi, 20); // dibatasi
});

test('ROP: layak bila BL ≤ 1500 g atau UK ≤ 34 mg; jendela 2–4 mg / 4 mg bila UK ≤ 30', () => {
  assert.equal(kelayakanRop({ beratLahir: 2800, gestasi: 38 }).layak, false);
  const a = kelayakanRop({ beratLahir: 1500, gestasi: 35 });
  assert.equal(a.layak, true);
  assert.deepEqual([a.jendela.dariHari, a.jendela.sampaiHari], [14, 28]);
  const b = kelayakanRop({ beratLahir: 1900, gestasi: 30 });
  assert.equal(b.layak, true);
  assert.deepEqual([b.jendela.dariHari, b.jendela.sampaiHari], [28, 35]);
  assert.equal(kelayakanRop({ beratLahir: 2000, gestasi: 34 }).layak, true);
  assert.equal(kelayakanRop({ beratLahir: null, gestasi: null }).dataKurang, true);
});

test('Kramer → perkiraan bilirubin & klasifikasi', () => {
  assert.equal(perkiraanKramer(0).klasifikasi, 'TIDAK_KUNING');
  assert.equal(perkiraanKramer(1, 60).perkiraan, 5);
  assert.equal(perkiraanKramer(2, 60).klasifikasi, 'RINGAN');
  assert.equal(perkiraanKramer(3, 60).klasifikasi, 'PERIKSA');
  assert.equal(perkiraanKramer(5, 60).klasifikasi, 'BERAT');
  assert.equal(perkiraanKramer(1, 20).klasifikasi, 'BERAT'); // < 24 jam
  assert.equal(perkiraanKramer(2, 15 * 24).klasifikasi, 'BERKEPANJANGAN');
  assert.equal(perkiraanKramer(6), null);
});

test('tanda bahaya otomatis dari TTV', () => {
  assert.deepEqual(tandaBahayaOtomatis({ suhu: 37.6, napas: 64 }), ['demam', 'napas_cepat']);
  assert.deepEqual(tandaBahayaOtomatis({ suhu: 35.2, napas: 25 }), ['hipotermi', 'napas_lambat']);
  assert.deepEqual(tandaBahayaOtomatis({ suhu: 36.8, napas: 45 }), []);
  assert.deepEqual(tandaBahayaOtomatis({ suhu: null, napas: '' }), []);
});

test('statusJendela', () => {
  const lahir = '2026-11-01 08:00:00';
  assert.equal(statusJendela(lahir, '2026-11-02 07:00:00', 24, 72), 'BELUM_WAKTUNYA');
  assert.equal(statusJendela(lahir, '2026-11-02 08:00:00', 24, 72), 'JATUH_TEMPO');
  assert.equal(statusJendela(lahir, '2026-11-04 08:00:00', 24, 72), 'TERLAMBAT');
});

test('ringkasan bayi: esensial, skrining KMK 84/2026, KN, klaim BPJS, ROP', () => {
  const lahir = '2026-11-01 08:00:00';
  // Umur 30 jam, belum ada apa pun
  const r0 = ringkasanBayi({ lahir, sekarang: '2026-11-02 14:00:00', beratLahir: 3100, gestasi: 39, esensial: null, hb0: null, skrining: [], kn: [], bpjs: true });
  assert.equal(r0.umur_jam, 30);
  assert.equal(r0.esensial.find((x) => x.kode === 'VIT_K').status, 'TERLAMBAT');
  assert.equal(r0.esensial.find((x) => x.kode === 'HB0').status, 'TERLAMBAT');
  assert.equal(r0.skrining.find((x) => x.kode === 'SHK').status, 'JATUH_TEMPO');
  assert.equal(r0.skrining.find((x) => x.kode === 'PJB').status, 'JATUH_TEMPO');
  assert.equal(r0.kn.find((x) => x.ke === 1).status, 'JATUH_TEMPO');
  assert.equal(r0.kn.find((x) => x.ke === 2).status, 'BELUM_WAKTUNYA');
  assert.equal(r0.klaim.bukti_shk, false);
  assert.equal(r0.rop.layak, false);
  assert.ok(!r0.skrining.some((x) => x.kode === 'SHK_ULANG'));

  // Lengkap: esensial, DBS diambil & dikirim, PJB lulus setelah ulang, ikterus, KN1
  const es = { imd_status: 'YA', imd_mulai: '2026-11-01 08:05:00', imd_durasi_menit: 45, vitk_status: 'YA', vitk_waktu: '2026-11-01 09:00:00', mata_status: 'YA', mata_waktu: '2026-11-01 09:00:00', hb0_status: null };
  const skrining = [
    { id: 1, jenis: 'SHK', status: 'DIKIRIM', percobaan_ke: 1, waktu_pengambilan: '2026-11-03 09:00:00', no_spesimen: 'KS-001', lab_tujuan: 'Lab SHK' },
    { id: 2, jenis: 'G6PD', status: 'HASIL_ADA', hasil: 'NORMAL', percobaan_ke: 1, waktu_pengambilan: '2026-11-03 09:00:00' },
    { id: 3, jenis: 'CAH', status: 'HASIL_ADA', hasil: 'TIDAK_NORMAL', percobaan_ke: 1, waktu_pengambilan: '2026-11-03 09:00:00', tindak_lanjut: null },
    { id: 4, jenis: 'PJB', status: 'HASIL_ADA', hasil: 'PERLU_ULANG', percobaan_ke: 1, waktu_pengambilan: '2026-11-02 10:00:00' },
    { id: 5, jenis: 'PJB', status: 'HASIL_ADA', hasil: 'NORMAL', percobaan_ke: 2, waktu_pengambilan: '2026-11-02 11:00:00' },
    { id: 6, jenis: 'IKTERUS', status: 'DITUNDA', alasan_tunda: 'NICU', percobaan_ke: 1 },
  ];
  const r1 = ringkasanBayi({ lahir, sekarang: '2026-11-03 12:00:00', beratLahir: 2300, gestasi: 36, esensial: es, hb0: { id: 9, waktu: '2026-11-01 10:00:00' }, skrining, kn: [{ id: 1, kn_ke: 1, waktu: '2026-11-02 10:00:00' }], bpjs: true });
  const st = (k) => [...r1.esensial, ...r1.skrining, ...r1.kn].find((x) => x.kode === k).status;
  assert.equal(st('IMD'), 'SELESAI');
  assert.match(r1.esensial[0].catatan, /< 60 menit/);
  assert.equal(st('HB0'), 'SELESAI');
  assert.equal(st('SHK'), 'MENUNGGU_HASIL');
  assert.equal(st('G6PD'), 'SELESAI');
  assert.equal(st('CAH'), 'TINDAK_LANJUT');
  assert.equal(st('PJB'), 'SELESAI');
  assert.equal(st('IKTERUS'), 'DITUNDA');
  assert.equal(st('KN1'), 'SELESAI');
  assert.equal(st('SHK_ULANG'), 'BELUM_WAKTUNYA'); // BBLR + prematur
  assert.equal(st('BERAT_LAHIR'), 'SELESAI');
  assert.equal(r1.klaim.bukti_shk, true);
  assert.equal(r1.klaim.bukti_shk_lengkap, true);
  assert.equal(r1.klaim.skrining_id, 1);

  // Penundaan > 14 hari → terlambat; SHK ulang hari ke-14 terpenuhi
  const r2 = ringkasanBayi({
    lahir, sekarang: '2026-11-16 09:00:00', beratLahir: 1400, gestasi: 31, esensial: es, hb0: null,
    skrining: [...skrining, { id: 7, jenis: 'SHK', status: 'SAMPEL_DIAMBIL', percobaan_ke: 2, waktu_pengambilan: '2026-11-15 09:00:00' }],
    kn: [], bpjs: false,
  });
  const st2 = (k) => r2.skrining.find((x) => x.kode === k)?.status;
  assert.equal(st2('IKTERUS'), 'TERLAMBAT');
  assert.equal(st2('SHK'), 'MENUNGGU_HASIL'); // sampel pertama tetap jadi skrining utama
  assert.equal(st2('SHK_ULANG'), 'MENUNGGU_HASIL');
  assert.equal(st2('ROP'), 'JATUH_TEMPO'); // BL 1400 g, UK 31 → hari 14–28
  assert.equal(r2.rop.layak, true);
});

test('ringkasan: pulang < 24 jam tanpa sampel → peringatan', () => {
  const r = ringkasanBayi({ lahir: '2026-11-01 08:00:00', sekarang: '2026-11-02 12:00:00', beratLahir: 3000, gestasi: 39, skrining: [], kn: [], pulangPada: '2026-11-01 20:00:00' });
  assert.ok(r.peringatan.some((p) => /pulang < 24 jam/.test(p)));
  const r2 = ringkasanBayi({ lahir: '2026-11-01', jamDiketahui: false, sekarang: '2026-11-02 12:00:00', beratLahir: 3000, gestasi: 39, skrining: [], kn: [] });
  assert.ok(r2.peringatan.some((p) => /Jam lahir/.test(p)));
});
