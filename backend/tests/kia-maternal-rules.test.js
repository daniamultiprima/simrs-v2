/**
 * Uji fungsi murni KIA maternal (tanpa DB): HPL Naegele, usia kehamilan, trimester, KSPR, cakupan
 * K1–K6, kunjungan berikutnya, 10T, jendela KF, peringatan klinis, ringkasan.
 *   node --test tests/kia-maternal-rules.test.js
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hplNaegele, hphtDariHpl, usiaKehamilan, trimester, tambahHari, selisihHari, umurTahun, skorKspr, kategoriKspr, ksprOtomatis, saranKsprDariAnc,
  cakupanAnc, kunjunganBerikutnya, kelengkapan10T, kfKe, jadwalKf, kfBerikutnya, peringatanAnc, peringatanNifas, tafsirSkriningJiwa,
  statusTdTerakhir, ttdKumulatif, nomorKunjungan, kodeKunjunganAnc, KSPR_ITEM,
} from '../src/modules/kia-maternal/maternal.rules.js';
import { ringkasanKehamilan } from '../src/modules/kia-maternal/ringkasan.js';

const HPHT = '2026-01-01';
const pada = (hari) => tambahHari(HPHT, hari);

test('HPL Naegele = HPHT + 280 hari, dan kebalikannya', () => {
  assert.equal(hplNaegele('2026-01-01'), '2026-10-08');
  assert.equal(hplNaegele('2023-05-20'), '2024-02-24'); // melewati Februari tahun kabisat
  assert.equal(hphtDariHpl('2026-10-08'), '2026-01-01');
  assert.equal(hplNaegele('bukan tanggal'), null);
  assert.equal(selisihHari('2026-01-01', '2026-03-01'), 59);
});

test('Usia kehamilan & trimester (minggu genap: TM1 ≤ 12, TM2 13–24, TM3 ≥ 25)', () => {
  assert.deepEqual(usiaKehamilan({ hpht: HPHT }, pada(84)), { minggu: 12, hari: 0, total_hari: 84 });
  assert.deepEqual(usiaKehamilan({ hpht: HPHT }, pada(89)), { minggu: 12, hari: 5, total_hari: 89 });
  // HPL koreksi USG menjadi dasar (HPHT diabaikan).
  assert.deepEqual(usiaKehamilan({ hpht: HPHT, hpl: tambahHari(hplNaegele(HPHT), 7) }, pada(89)), { minggu: 11, hari: 5, total_hari: 82 });
  assert.equal(usiaKehamilan({ hpht: HPHT }, '2025-12-31'), null);
  assert.deepEqual([0, 12, 13, 24, 25, 40].map(trimester), [1, 1, 2, 2, 3, 3]);
  assert.equal(trimester(-1), null);
  assert.equal(umurTahun('1990-06-15', '2026-06-14'), 35);
  assert.equal(umurTahun('1990-06-15', '2026-06-15'), 36);
});

test('KSPR: skor awal 2, item 4/8, kategori KRR/KRT/KRST', () => {
  assert.equal(KSPR_ITEM.length, 28);
  assert.deepEqual(skorKspr([]), { item: [], skor: 2, kategori: 'KRR' });
  assert.deepEqual(skorKspr(['PENDEK', 'PENDEK', 'ASING']), { item: ['PENDEK'], skor: 6, kategori: 'KRT' });
  assert.equal(skorKspr(['RIW_SESAR']).skor, 10);
  assert.equal(skorKspr(['RIW_SESAR']).kategori, 'KRT');
  assert.deepEqual(skorKspr(['RIW_SESAR', 'PENDEK']), { item: ['PENDEK', 'RIW_SESAR'], skor: 14, kategori: 'KRST' });
  assert.equal(skorKspr(['PERDARAHAN', 'PREEKLAMPSIA']).skor, 18);
  assert.deepEqual([2, 5, 6, 10, 11, 12, 30].map(kategoriKspr), ['KRR', 'KRR', 'KRT', 'KRT', 'KRT', 'KRST', 'KRST']);
});

test('KSPR otomatis dari identitas & saran dari temuan ANC', () => {
  assert.deepEqual(ksprOtomatis({ umur: 16, gravida: 1, partus: 0, abortus: 0 }), ['MUDA_HAMIL1']);
  assert.deepEqual(ksprOtomatis({ umur: 36, gravida: 1, partus: 0, abortus: 0 }), ['TUA_HAMIL1']);
  assert.deepEqual(ksprOtomatis({ umur: 36, gravida: 3, partus: 2, abortus: 0 }), ['TUA_UMUR']);
  assert.deepEqual(ksprOtomatis({ umur: 28, gravida: 6, partus: 4, hidup: 4, abortus: 1, tb_cm: 145 }), ['PENDEK', 'BANYAK_ANAK', 'GAGAL_HAMIL']);
  assert.deepEqual(ksprOtomatis({ umur: 28, gravida: 6, partus: 4, hidup: 3, abortus: 0, tb_cm: 150 }), []);
  const saran = saranKsprDariAnc(
    [
      { hb: 10.2, td_sistolik: 150, td_diastolik: 95, edema: 1, usia_kehamilan_minggu: 30, presentasi: 'BOKONG' },
      { usia_kehamilan_minggu: 37, presentasi: 'LINTANG' },
    ],
    { ukMingguKini: 42 },
  );
  assert.deepEqual(saran.sort(), ['BENGKAK_HIPERTENSI', 'KURANG_DARAH', 'LINTANG', 'SEROTINUS']);
});

const anc6 = [
  { id: 1, tanggal: pada(70), trimester: 1, is_dokter: 1, usg: 1 },
  { id: 2, tanggal: pada(112), trimester: 2, is_dokter: 0, usg: 0 },
  { id: 3, tanggal: pada(161), trimester: 2, is_dokter: 0, usg: 0 },
  { id: 4, tanggal: pada(203), trimester: 3, is_dokter: 0, usg: 0 },
  { id: 5, tanggal: pada(238), trimester: 3, is_dokter: 1, usg: 1 },
  { id: 6, tanggal: pada(259), trimester: 3, is_dokter: 0, usg: 0 },
];

test('Cakupan ANC K1–K6 per trimester, dokter & USG; kode K1M/K1A', () => {
  const c = cakupanAnc([...anc6].reverse());
  assert.equal(c.total, 6);
  assert.deepEqual(c.per_trimester, { 1: 1, 2: 2, 3: 3 });
  assert.equal(c.memenuhi_k6, true);
  assert.equal(c.memenuhi_dokter, true);
  assert.equal(c.memenuhi_usg, true);
  assert.equal(c.k1_murni, true);
  assert.deepEqual(c.kunjungan.map((k) => k.id), [1, 2, 3, 4, 5, 6]);
  const kurang = cakupanAnc(anc6.slice(1));
  assert.equal(kurang.memenuhi_k6, false);
  assert.deepEqual(kurang.kurang_per_trimester, { 1: 1, 2: 0, 3: 0 });
  assert.equal(kurang.memenuhi_dokter, false);
  assert.equal(kodeKunjunganAnc(1, 1), 'K1M');
  assert.equal(kodeKunjunganAnc(1, 2), 'K1A');
  assert.equal(kodeKunjunganAnc(4, 3), 'K4');
  assert.equal(kodeKunjunganAnc(9, 3), 'K6');
  assert.deepEqual([...nomorKunjungan([{ id: 9, tanggal: pada(100) }, { id: 3, tanggal: pada(50) }])], [[3, 1], [9, 2]]);
});

test('Kunjungan ANC berikutnya: interval 4/2/1 minggu, kuota trimester, HPL, terlambat', () => {
  const keh = { hpht: HPHT, hpl: hplNaegele(HPHT), status: 'AKTIF' };
  // Belum ada ANC → hari ini.
  assert.deepEqual(kunjunganBerikutnya(keh, [], pada(60)), { tanggal: pada(60), uk_minggu: 8, trimester: 1, alasan: 'Belum ada kunjungan ANC — lakukan K1 secepatnya', terlambat: false });
  // UK 16 minggu → +4 minggu.
  assert.equal(kunjunganBerikutnya(keh, [{ tanggal: pada(112), trimester: 2 }], pada(112)).tanggal, pada(140));
  // UK 30 minggu → +2 minggu; UK 37 → +1 minggu.
  assert.equal(kunjunganBerikutnya(keh, [{ tanggal: pada(210), trimester: 3 }], pada(210)).tanggal, pada(224));
  assert.equal(kunjunganBerikutnya(keh, [{ tanggal: pada(259), trimester: 3 }], pada(259)).tanggal, pada(266));
  // Kuota TM2 baru 1× pada UK 23 minggu → dimajukan ke akhir TM2 (hari ke-174).
  const n = kunjunganBerikutnya(keh, [{ tanggal: pada(56), trimester: 1 }, { tanggal: pada(161), trimester: 2 }], pada(161));
  assert.equal(n.tanggal, pada(174));
  assert.match(n.alasan, /TM2/);
  // Tidak melewati HPL; tanggal lampau → terlambat.
  assert.equal(kunjunganBerikutnya(keh, [{ tanggal: pada(278), trimester: 3 }], pada(278)).tanggal, keh.hpl);
  assert.equal(kunjunganBerikutnya(keh, [{ tanggal: pada(112), trimester: 2 }], pada(150)).terlambat, true);
  assert.equal(kunjunganBerikutnya({ ...keh, status: 'SELESAI' }, [], pada(100)), null);
});

test('Kelengkapan 10T', () => {
  const kosong = kelengkapan10T({ tb_cm: null }, []);
  assert.equal(kosong.length, 10);
  assert.ok(kosong.filter((t) => t.kode !== 'T9').every((t) => !t.lengkap));
  assert.equal(kosong.find((t) => t.kode === 'T9').lengkap, true); // tidak ada temuan → tatalaksana tidak diperlukan
  const anc = [
    { id: 1, tanggal: pada(70), bb_kg: 55, td_sistolik: 110, td_diastolik: 70, lila_cm: 24, status_td: 'T2', td_diberikan: 'T3', ttd_diberikan_jumlah: 30, hb: 12, golongan_darah: 'O', protein_urin: 'NEGATIF', gula_darah: 90, hiv: 'NONREAKTIF', sifilis: 'NONREAKTIF', hbsag: 'NONREAKTIF', konseling: ['GIZI'], skrining_jiwa_instrumen: 'EPDS', skrining_jiwa_skor: 4 },
    { id: 2, tanggal: pada(200), tfu_cm: 27, presentasi: 'KEPALA', djj: 140, ttd_diberikan_jumlah: 60 },
  ];
  const lengkap = kelengkapan10T({ tb_cm: 155, kspr_kategori: 'KRR' }, anc);
  assert.deepEqual(lengkap.filter((t) => !t.lengkap).map((t) => t.kode), []);
  assert.equal(lengkap.find((t) => t.kode === 'T6').keterangan, 'Status terakhir T3');
  // Temuan anemia tanpa tatalaksana → T9 belum; lab tanpa HIV → T8 belum.
  const t = kelengkapan10T({ tb_cm: 155 }, [{ ...anc[0], hb: 9.5, hiv: null }]);
  assert.equal(t.find((x) => x.kode === 'T9').lengkap, false);
  assert.match(t.find((x) => x.kode === 'T8').keterangan, /HIV/);
  assert.equal(statusTdTerakhir(anc), 'T3');
  assert.deepEqual([...ttdKumulatif(anc)], [[1, 30], [2, 90]]);
});

test('Jendela KF1–KF4 (6 jam–2 hari, 3–7, 8–28, 29–42 hari)', () => {
  const salin = '2026-11-01 10:00:00';
  assert.match(kfKe(salin, '2026-11-01 14:00').galat, /6 jam/);
  assert.match(kfKe(salin, '2026-11-01 09:00').galat, /sebelum/);
  const ke = (w) => kfKe(salin, w).ke;
  assert.deepEqual(['2026-11-01 16:30', '2026-11-03 09:00', '2026-11-04 08:00', '2026-11-08 08:00', '2026-11-09 08:00', '2026-11-29 08:00', '2026-11-30 08:00', '2026-12-13 08:00'].map(ke), [1, 1, 2, 2, 3, 3, 4, 4]);
  assert.match(kfKe(salin, '2026-12-14 08:00').galat, /42 hari/);
  assert.equal(kfKe(null, '2026-12-14').ke, null);
  const j = jadwalKf(salin, [{ id: 7, ke: 1, waktu: '2026-11-02 08:00:00' }], '2026-11-05');
  assert.deepEqual(j.map((x) => x.status), ['SELESAI', 'BERJALAN', 'AKAN_DATANG', 'AKAN_DATANG']);
  assert.deepEqual([j[1].mulai, j[1].akhir, j[3].akhir], ['2026-11-04', '2026-11-08', '2026-12-13']);
  assert.equal(jadwalKf(salin, [], '2026-11-10')[1].status, 'TERLEWAT');
  assert.equal(kfBerikutnya(salin, [{ ke: 1 }, { ke: 2 }], '2026-11-06').ke, 3);
  assert.equal(kfBerikutnya(salin, [], '2027-01-01'), null);
});

test('Peringatan klinis ANC & nifas', () => {
  const kode = (a) => peringatanAnc(a).map((p) => p.kode);
  assert.deepEqual(kode({ lila_cm: 23.4 }), ['KEK']);
  assert.deepEqual(kode({ lila_cm: 23.5 }), []);
  assert.deepEqual(kode({ td_sistolik: 140, td_diastolik: 85 }), ['HIPERTENSI']);
  assert.deepEqual(kode({ td_sistolik: 165, td_diastolik: 100, protein_urin: 'POS2' }), ['HIPERTENSI_BERAT', 'PREEKLAMPSIA']);
  assert.deepEqual(kode({ hb: 10.9 }), ['ANEMIA']);
  assert.deepEqual(kode({ hb: 6.5 }), ['ANEMIA_BERAT']);
  assert.deepEqual(kode({ hb: 11 }), []);
  assert.deepEqual(kode({ djj: 100, hiv: 'REAKTIF' }), ['DJJ', 'HIV_REAKTIF']);
  assert.deepEqual(kode({ skrining_jiwa_instrumen: 'SRQ20', skrining_jiwa_skor: 6 }), ['SKRINING_JIWA']);
  assert.equal(tafsirSkriningJiwa('EPDS', 12), 'NEGATIF');
  assert.equal(tafsirSkriningJiwa('EPDS', 13), 'POSITIF');
  assert.equal(tafsirSkriningJiwa('LAINNYA', 13), null);
  const nk = peringatanNifas({ suhu: 38.2, perdarahan_ml: 600, epds_skor: 15, tanda_bahaya: ['DEMAM'] }).map((p) => p.kode);
  assert.deepEqual(nk, ['DEMAM', 'HPP', 'EPDS', 'TANDA_BAHAYA']);
  assert.deepEqual(peringatanNifas({ epds_skor: 2, epds_menyakiti_diri: 1 }).map((p) => p.kode), ['EPDS_10']);
});

test('Ringkasan kehamilan', () => {
  const keh = { id: 1, hpht: HPHT, hpl: hplNaegele(HPHT), status: 'AKTIF', kspr_skor: 6, kspr_kategori: 'KRT', kspr_item: ['PENDEK'], tb_cm: 144 };
  const anc = [{ id: 1, tanggal: pada(70), trimester: 1, usia_kehamilan_minggu: 10, is_dokter: 1, usg: 1, hb: 10, ttd_diberikan_jumlah: 30 }];
  const r = ringkasanKehamilan(keh, anc, [], pada(80));
  assert.deepEqual(r.uk_kini, { minggu: 11, hari: 3, total_hari: 80 });
  assert.equal(r.trimester_kini, 1);
  assert.equal(r.sisa_hari_hpl, 200);
  assert.equal(r.kspr.kategori, 'KRT');
  assert.equal(r.ttd_kumulatif, 30);
  assert.deepEqual(r.saran_kspr, ['KURANG_DARAH']);
  assert.deepEqual(r.peringatan_terakhir.map((p) => p.kode), ['ANEMIA']);
  assert.equal(r.kode_kunjungan[0].kode, 'K1M');
  assert.equal(r.kunjungan_berikutnya.tanggal, pada(98));
  assert.equal(r.nifas, null);
  const selesai = ringkasanKehamilan({ ...keh, status: 'SELESAI', tanggal_selesai: pada(273), waktu_persalinan: `${pada(273)} 03:00:00` }, anc, [], pada(276));
  assert.equal(selesai.kunjungan_berikutnya, null);
  assert.deepEqual(selesai.nifas.jadwal.map((x) => x.status), ['TERLEWAT', 'BERJALAN', 'AKAN_DATANG', 'AKAN_DATANG']);
});
