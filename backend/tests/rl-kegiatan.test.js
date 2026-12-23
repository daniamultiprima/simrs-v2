/**
 * Uji unit agregasi RL 3.6, 3.7, 3.11–3.17 (SIRS revisi 6.3) — fungsi murni tanpa database.
 * Jalankan:  npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BARIS_RL36, BARIS_RL37, BARIS_RL311, BARIS_RL313, BARIS_RL314, BARIS_RL315, KOLOM_RUJUKAN, KODE_RL_BARIS, KEGIATAN_RL36, KEGIATAN_RL37, GRUP_RL36,
  asalDariCaraMasuk, barisKebidanan, barisNeonatal, barisLahirHidup, agregatRujukan, agregatJumlah, agregatRehab, agregatJiwa,
  agregatPembedahan, agregatKB, agregatObat, cekKegiatan, pecahRlBaris,
} from '../src/modules/pelaporan/rl3-kegiatan.js';

const baris = (rows, no) => rows.find((r) => r.no === no);

test('definisi: nomor baris unik & urutan kolom matriks rujukan sesuai juknis', () => {
  for (const def of [BARIS_RL36, BARIS_RL37, BARIS_RL311, BARIS_RL313, BARIS_RL314, BARIS_RL315]) {
    assert.equal(new Set(def.map((b) => b.no)).size, def.length);
  }
  assert.equal(new Set(KEGIATAN_RL36).size, KEGIATAN_RL36.length);
  assert.equal(new Set(KEGIATAN_RL37).size, KEGIATAN_RL37.length);
  assert.deepEqual(KOLOM_RUJUKAN.map((k) => k.key), [
    'rm_rs', 'rm_bidan', 'rm_puskesmas', 'rm_faskes_lain', 'rm_hidup', 'rm_mati', 'rm_total',
    'rnm_hidup', 'rnm_mati', 'rnm_total', 'nr_hidup', 'nr_mati', 'nr_total', 'dirujuk',
  ]);
  assert.equal(BARIS_RL311.length, 16);
  assert.equal(BARIS_RL315.length, 8);
  assert.ok(KODE_RL_BARIS.includes('RL3.13:2.1') && KODE_RL_BARIS.includes('RL3.14:16.5') && !KODE_RL_BARIS.includes('RL3.14:16'));
  assert.deepEqual(pecahRlBaris('RL3.13:3.10'), { form: 'RL3.13', no: '3.10' });
  assert.equal(pecahRlBaris('RL3.6:1'), null);
});

test('asal rujukan bawaan dari cara masuk', () => {
  assert.equal(asalDariCaraMasuk('RUJUKAN_FKTP'), 'PUSKESMAS');
  assert.equal(asalDariCaraMasuk('RUJUKAN_FKRTL'), 'RS');
  assert.equal(asalDariCaraMasuk('DIANTAR_POLISI'), 'NON_MEDIS');
  assert.equal(asalDariCaraMasuk('DATANG_SENDIRI'), 'NON_RUJUKAN');
  assert.equal(asalDariCaraMasuk(null), 'NON_RUJUKAN');
});

test('cekKegiatan: grup pilih-satu & penyebab kematian', () => {
  assert.deepEqual(cekKegiatan(BARIS_RL36, GRUP_RL36, ['persalinan_sc', 'antenatal'], null), []);
  assert.equal(cekKegiatan(BARIS_RL36, GRUP_RL36, ['persalinan_sc', 'persalinan_normal'], null).length, 1);
  assert.equal(cekKegiatan(BARIS_RL36, GRUP_RL36, ['ko_eklamsia'], 'ko_infeksi').length, 1);
});

test('RL 3.6: matriks rujukan, induk = jumlah anak, kematian hanya pada penyebab utama', () => {
  const entri = [
    // Rujukan Puskesmas, SC + pre-eklamsia + anemia, ibu meninggal karena pre-eklamsia, (tidak dirujuk)
    { pasien_id: 1, asal: 'PUSKESMAS', baris: barisKebidanan({ kegiatan: ['persalinan_sc', 'ko_preeklamsia', 'kno_anemia'], mati: true, sebab_kematian: 'ko_preeklamsia' }) },
    // Datang sendiri, persalinan normal, pulang hidup lalu dirujuk
    { pasien_id: 2, asal: 'NON_RUJUKAN', dirujuk: true, baris: barisKebidanan({ kegiatan: ['persalinan_normal', 'buku_kia', 'ko_infeksi'] }) },
    // Ibu yang sama datang lagi: buku KIA hanya dihitung sekali per pasien
    { pasien_id: 2, asal: 'NON_RUJUKAN', baris: barisKebidanan({ kegiatan: ['buku_kia', 'antenatal'] }) },
    // Rujukan non medis (kepolisian): aborsi indikasi perkosaan
    { pasien_id: 3, asal: 'NON_MEDIS', baris: barisKebidanan({ kegiatan: ['aborsi_perkosaan'] }) },
  ];
  const rows = agregatRujukan(BARIS_RL36, entri);
  assert.equal(rows.length, BARIS_RL36.length);
  const sc = baris(rows, '3.4');
  assert.equal(sc.rm_puskesmas, 1);
  assert.equal(sc.rm_mati, 1);
  assert.equal(sc.rm_total, 1);
  // Kematian dihitung di pre-eklamsia (penyebab), anemia (bukan penyebab) tidak dihitung sama sekali.
  assert.equal(baris(rows, '4.3').rm_mati, 1);
  assert.equal(baris(rows, '7.6').rm_total, 0);
  // Total rujukan medis = RS + Bidan + Puskesmas + Faskes lain = hidup + mati
  for (const r of rows.filter((x) => !x.induk)) {
    assert.equal(r.rm_rs + r.rm_bidan + r.rm_puskesmas + r.rm_faskes_lain, r.rm_hidup + r.rm_mati);
    assert.equal(r.rm_total, r.rm_hidup + r.rm_mati);
  }
  // Induk 3 = jumlah 3.1–3.4
  assert.equal(baris(rows, '3').nr_hidup, 1);
  assert.equal(baris(rows, '3').rm_mati, 1);
  assert.equal(baris(rows, '3').dirujuk, 1);
  // Buku KIA: 1× per ibu, tidak diisi di kolom dirujuk
  assert.equal(baris(rows, '1').nr_hidup, 1);
  assert.equal(baris(rows, '1').dirujuk, 0);
  assert.equal(baris(rows, '5.2').rnm_hidup, 1);
  assert.equal(baris(rows, '5').rnm_total, 1);
});

test('RL 3.7: kelas berat lahir × usia gestasi', () => {
  assert.equal(barisLahirHidup(35, 2000), '1.1.1');
  assert.equal(barisLahirHidup(30, 1200), '1.1.2');
  assert.equal(barisLahirHidup(26, 800), '1.1.3');
  assert.equal(barisLahirHidup(39, 3100), '1.2.2');
  assert.equal(barisLahirHidup(39, 2400), '1.2.1');
  assert.equal(barisLahirHidup(40, 4000), '1.2.3');
  assert.equal(barisLahirHidup(42, 3500), '1.3.2');
  assert.equal(barisLahirHidup(36, 2600), null); // prematur ≥ 2500 g tidak ada barisnya
  assert.equal(barisLahirHidup(null, 3000), null);
});

test('RL 3.7: baris turunan neonatal (lahir mati, kematian, BBLR, umur, gizi buruk)', () => {
  const mati = barisNeonatal({ status_lahir: 'MATI_INTRAPARTUM', kegiatan: ['imd'] });
  assert.deepEqual(mati.baris, [{ no: '2.2', status: 'mati' }]);

  // Bayi lahir hidup prematur BBLR, meninggal umur 3 hari karena sepsis (asfiksia bukan penyebab)
  const r = barisNeonatal({
    status_lahir: 'HIDUP', usia_gestasi_minggu: 34, berat_lahir_gram: 1800, kegiatan: ['kn_asfiksia', 'kn_sepsis', 'imd'],
    sebab_kematian: 'kn_sepsis', meninggal: true, umur_hari_meninggal: 3, umur_hari: 0, umur_bulan: 0, jenis_kunjungan: 'RI',
  });
  const nos = Object.fromEntries(r.baris.map((b) => [b.no, b.status]));
  assert.equal(nos['1.1.1'], 'mati');
  assert.equal(nos['3.1'], 'mati');
  assert.equal(nos['4.7'], 'mati');
  assert.equal(nos['4.1'], undefined); // bukan penyebab utama
  assert.equal(nos['4.3'], undefined); // BBLR otomatis, tapi bukan penyebab kematian
  assert.equal(nos['6'], 'mati');
  assert.equal(nos['8.1'], 'mati');

  // Balita 20 bulan gizi buruk rawat inap
  const g = barisNeonatal({ kegiatan: ['gizi_buruk', 'balita_vit_a'], umur_hari: 600, umur_bulan: 20, jenis_kunjungan: 'RI' });
  assert.deepEqual(g.baris.map((b) => b.no).sort(), ['16.2', '17.2', '8.3', '9.2'].sort());
  // Bayi 3 bulan gizi buruk rawat jalan → 9.1 tanpa baris 17 (tidak ada baris RJ 0–5 bulan)
  const g2 = barisNeonatal({ kegiatan: ['gizi_buruk'], umur_hari: 95, umur_bulan: 3, jenis_kunjungan: 'RJ' });
  assert.deepEqual(g2.baris.map((b) => b.no).sort(), ['8.2', '9.1']);
  // Gizi buruk pada pasien ≥ 5 tahun → peringatan
  assert.deepEqual(barisNeonatal({ kegiatan: ['gizi_buruk'], umur_hari: 3000, umur_bulan: 100 }).peringatan, ['gizi_buruk_bukan_balita']);
});

test('RL 3.7: agregasi — lahir mati hanya kolom mati, induk berjenjang, dirujuk', () => {
  const entri = [
    { pasien_id: 10, asal: 'BIDAN', baris: barisNeonatal({ status_lahir: 'MATI_ANTEPARTUM', kegiatan: [] }).baris },
    { pasien_id: 11, asal: 'NON_RUJUKAN', dirujuk: true, baris: barisNeonatal({ status_lahir: 'HIDUP', usia_gestasi_minggu: 38, berat_lahir_gram: 3000, kegiatan: ['imd', 'shk'] }).baris },
    { pasien_id: 12, asal: 'NON_RUJUKAN', baris: barisNeonatal({ status_lahir: 'HIDUP', usia_gestasi_minggu: 33, berat_lahir_gram: 1400, kegiatan: [] }).baris },
  ];
  const rows = agregatRujukan(BARIS_RL37, entri);
  assert.equal(baris(rows, '2.1').rm_bidan, 1);
  assert.equal(baris(rows, '2.1').rm_mati, 1);
  assert.equal(baris(rows, '2.1').rm_hidup, 0);
  assert.equal(baris(rows, '1').nr_hidup, 2); // 1 ← 1.1 ← 1.1.2 & 1 ← 1.2 ← 1.2.2
  assert.equal(baris(rows, '1.1').nr_hidup, 1);
  assert.equal(baris(rows, '1.2.2').dirujuk, 1);
  assert.equal(baris(rows, '4.3').nr_hidup, 1); // BBLR otomatis (1400 g)
  assert.equal(baris(rows, 'A').nr_hidup, null); // judul seksi kosong
  assert.equal(baris(rows, '8.1').nr_hidup, 2);
});

test('RL 3.11 / 3.14: jumlah per baris, induk 16 = jumlah 16.x, TOTAL = daun', () => {
  const r311 = agregatJumlah(BARIS_RL311, [{ no: '1', jumlah: 3 }, { no: '1', jumlah: 2 }, { no: '14', jumlah: 1 }, { no: '77', jumlah: 9 }]);
  assert.equal(baris(r311, '1').jumlah, 5);
  assert.equal(baris(r311, '99').jumlah, 6);
  assert.equal(baris(r311, '99').kegiatan, 'TOTAL');
  const r314 = agregatJumlah(BARIS_RL314, [{ no: '16.1', jumlah: 2 }, { no: '16.3', jumlah: 1 }, { no: '5', jumlah: 10 }, { no: '16', jumlah: 4 }]);
  assert.equal(baris(r314, '16').jumlah, 3);
  assert.equal(baris(r314, '5').jumlah, 10);
  assert.equal(baris(r314, '99').jumlah, 13); // baris induk "16" yang dipetakan langsung diabaikan
});

test('RL 3.13: baris anak menghitung tindakan kelompoknya pada pasien < 18 tahun; TOTAL tanpa ganda', () => {
  const rows = agregatRehab([
    { no: '2.1', jumlah: 4, umur_tahun: 40 },
    { no: '2.3', jumlah: 3, umur_tahun: 7 },
    { no: '2.6', jumlah: 1, umur_tahun: 5 },
    { no: '3.3', jumlah: 2, umur_tahun: 10 },
    { no: '5.1', jumlah: 1, umur_tahun: 9 },
  ]);
  assert.equal(baris(rows, '2.3').jumlah, 3);
  assert.equal(baris(rows, '2.6').jumlah, 4); // 1 langsung + 3 elektroterapi anak
  assert.equal(baris(rows, '3.9').jumlah, 2);
  assert.equal(baris(rows, '2').jumlah, null); // judul kelompok
  assert.equal(baris(rows, '99').jumlah, 11);
});

test('RL 3.15: satu kunjungan pada terapi utama + fallback diagnosis F', () => {
  const rows = agregatJiwa(
    [
      { kunjungan_id: 1, jk: 'L', no: '1', nilai: 100 },
      { kunjungan_id: 1, jk: 'L', no: '3', nilai: 300 },
      { kunjungan_id: 1, jk: 'L', no: '4', nilai: 150 },
      { kunjungan_id: 2, jk: 'P', no: '1', nilai: 100 },
      { kunjungan_id: 3, jk: 'P', no: '6', nilai: 200 },
      { kunjungan_id: 3, jk: 'P', no: '2', nilai: 200 },
    ],
    [{ kunjungan_id: 2, jk: 'P' }, { kunjungan_id: 4, jk: 'L' }],
  );
  assert.deepEqual([baris(rows, '1').l, baris(rows, '1').p], [1, 1]); // kunjungan 4 (fallback) & 2
  assert.equal(baris(rows, '3').l, 1);
  assert.equal(baris(rows, '4').jumlah, 0);
  assert.equal(baris(rows, '2').p, 1); // seri nilai → nomor terkecil
  assert.equal(baris(rows, '99').jumlah, 4);
});

test('RL 3.12: golongan × spesialisasi', () => {
  const { rows, tanpaGolongan, tanpaSpesialisasi } = agregatPembedahan([
    { spesialisasi: 'OBGIN', golongan: 'BESAR' },
    { spesialisasi: 'OBGIN', golongan: 'SEDANG' },
    { spesialisasi: 'MATA', golongan: 'KECIL' },
    { spesialisasi: null, golongan: 'KHUSUS' },
    { spesialisasi: 'BEDAH', golongan: null },
  ]);
  assert.equal(rows.length, 17);
  assert.deepEqual({ ...baris(rows, '2') }, { no: '2', spesialisasi: 'Obstetri dan Ginekologi', khusus: 0, besar: 1, sedang: 1, kecil: 0, total: 2 });
  assert.equal(baris(rows, '16').khusus, 1);
  assert.equal(baris(rows, '99').total, 4);
  assert.equal(tanpaGolongan, 1);
  assert.equal(tanpaSpesialisasi, 1);
});

test('RL 3.16: KB per metode', () => {
  const rows = agregatKB([
    { metode: 'AKDR', pelayanan: 'PASCA_PERSALINAN' },
    { metode: 'AKDR', pelayanan: 'INTERVAL', efek_samping: 1 },
    { metode: 'SUNTIK', pelayanan: null, kegagalan: true, drop_out: 1 },
    { metode: 'MOW', pelayanan: 'PASCA_KEGUGURAN', komplikasi: 1 },
  ]);
  assert.equal(baris(rows, '4').total, 2);
  assert.equal(baris(rows, '4').efek_samping, 1);
  assert.equal(baris(rows, '5').total, 0);
  assert.equal(baris(rows, '5').kegagalan, 1);
  assert.equal(baris(rows, '99').total, 3);
  assert.equal(baris(rows, '99').pasca_keguguran, 1);
  assert.equal(baris(rows, '99').drop_out, 1);
});

test('RL 3.17: item obat per golongan generik × Fornas', () => {
  const rows = agregatObat([
    { generik: 1, fornas: 1, tersedia: 1 },
    { generik: 1, fornas: 1, tersedia: 0 },
    { generik: 0, fornas: 1, tersedia: 1 },
    { generik: '1', fornas: 0, tersedia: 1 },
    { generik: 0, fornas: 0, tersedia: 0 },
  ]);
  assert.deepEqual(rows.map((r) => [r.no, r.jumlah_item, r.tersedia]), [['1', 2, 1], ['2', 1, 1], ['3', 1, 1], ['4', 1, 0], ['99', 5, 3]]);
});
