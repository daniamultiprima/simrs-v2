/**
 * Uji MURNI (tanpa DB) mesin z-skor WHO & aturan skrining SDIDTK — modul tumbuh-kembang (migrasi 808).
 *
 *   node --test tests/tumbuh-kembang-zscore.test.js
 *
 * Nilai rujukan:
 *  - tabel LMS WHO sendiri (median → z 0; nilai pada ±2 SD → ±2; penyesuaian WHO untuk |z| > 3);
 *  - nilai uji paket resmi WHO `anthro` (tests/testthat: BB/U 17 kg P 1522 hari → 0,24; PB 72,86 cm terlentang
 *    L 987 hari → −6,09 + flag) dan `anthroplus` (umur ~60 bulan);
 *  - contoh baris survei WHO 2007 (anthroplus data-raw/survey_who2007_z.csv, z dari makro WHO lama);
 *  - tabel sederhana WHO BB/U 12 bulan (L: −2 SD 7,7 · median 9,6 · +2 SD 12,0 kg; P: median 8,9 kg).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HARI_PER_BULAN, hitungAntropometri, kurva, nilaiPadaZ, tabelLms, umurHari, zLms, zLmsDisesuaikan,
} from '../src/modules/tumbuh-kembang/zscore.js';
import { kategori, KATEGORI } from '../src/modules/tumbuh-kembang/kategori.js';
import {
  cekUmur, kelompokKpsp, kelompokTdd, nilaiSkrining, umurBulanKpsp, instrumenBerlaku,
} from '../src/modules/tumbuh-kembang/skrining.rules.js';

const T = tabelLms();
const hit = (o) => hitungAntropometri(o);
const z = (h, k) => h.indikator[k]?.z ?? null;
const r2 = (x) => Math.round(x * 100) / 100 + 0; // + 0: −0 → 0 (sama dengan mesin)

test('tabel LMS lengkap & bersambung (WHO 2006 per hari 0–1826, WHO 2007 per bulan 60–229)', () => {
  assert.equal(T.bb_u.lms[1].length, 1827);
  assert.equal(T.tb_u.lms[2].length, 1827);
  assert.equal(T.lila_u.mulai, 91);
  assert.equal(T.bb_pb.mulai, 45);
  assert.equal(T.bb_pb.akhir, 110);
  assert.equal(T.bb_tb.mulai, 65);
  assert.equal(T.bb_tb.akhir, 120);
  assert.equal(T.bb_u_2007.akhir, 121);
  assert.equal(T.tb_u_2007.akhir, 229);
  // Nilai pertama weianthro.txt (L, hari 0): 0.3487 3.3464 0.14602
  assert.deepEqual(T.bb_u.lms[1][0], [0.3487, 3.3464, 0.14602]);
  // PB vs TB WHO: median L hari 730 (terlentang) 87,8 vs hari 731 (berdiri) 87,1 — selisih ~0,7 cm.
  assert.equal(T.tb_u.lms[1][730][1], 87.8018);
  assert.equal(T.tb_u.lms[1][731][1], 87.1303);
});

test('median → z 0 dan nilai pada ±2 SD → ±2 untuk setiap indikator & jenis kelamin', () => {
  for (const jk of ['L', 'P']) {
    const s = jk === 'L' ? 1 : 2;
    for (const hari of [0, 100, 400, 1000, 1800]) {
      const lms = { bb: T.bb_u.lms[s][hari], tb: T.tb_u.lms[s][hari], lk: T.lk_u.lms[s][hari] };
      const cara = hari < 731 ? 'TERLENTANG' : 'BERDIRI';
      const m = hit({ jenis_kelamin: jk, umur_hari: hari, bb_kg: lms.bb[1], pb_tb_cm: lms.tb[1], cara_ukur: cara, lk_cm: lms.lk[1] });
      assert.equal(z(m, 'bb_u'), 0, `BB/U median ${jk} ${hari}`);
      assert.equal(z(m, 'tb_u'), 0, `PB-TB/U median ${jk} ${hari}`);
      assert.equal(z(m, 'lk_u'), 0, `LK/U median ${jk} ${hari}`);
      for (const sd of [-2, 2]) {
        const v = hit({ jenis_kelamin: jk, umur_hari: hari, bb_kg: nilaiPadaZ(lms.bb, sd), pb_tb_cm: nilaiPadaZ(lms.tb, sd), cara_ukur: cara, lk_cm: nilaiPadaZ(lms.lk, sd) });
        assert.equal(z(v, 'bb_u'), sd);
        assert.equal(z(v, 'tb_u'), sd);
        assert.equal(z(v, 'lk_u'), sd);
      }
    }
    // BB/PB (umur < 731 hari) pada PB 75,0 cm & BB/TB (≥ 731 hari) pada TB 95,0 cm.
    const pb = T.bb_pb.lms[s][Math.round((75 - 45) * 10)];
    const tb = T.bb_tb.lms[s][Math.round((95 - 65) * 10)];
    assert.equal(z(hit({ jenis_kelamin: jk, umur_hari: 365, bb_kg: pb[1], pb_tb_cm: 75, cara_ukur: 'TERLENTANG' }), 'bb_tb'), 0);
    assert.equal(z(hit({ jenis_kelamin: jk, umur_hari: 365, bb_kg: nilaiPadaZ(pb, -2), pb_tb_cm: 75, cara_ukur: 'TERLENTANG' }), 'bb_tb'), -2);
    assert.equal(z(hit({ jenis_kelamin: jk, umur_hari: 1200, bb_kg: nilaiPadaZ(tb, 2), pb_tb_cm: 95, cara_ukur: 'BERDIRI' }), 'bb_tb'), 2);
    // WHO 2007 (bulan bulat → tanpa interpolasi): IMT/U & TB/U median 120 bulan.
    const b07 = T.imt_u_2007.lms[s][120 - 60];
    const h07 = T.tb_u_2007.lms[s][120 - 60];
    const tinggi = h07[1];
    const bb = b07[1] * (tinggi / 100) ** 2;
    const r = hit({ jenis_kelamin: jk, umur_hari: 120 * HARI_PER_BULAN, bb_kg: bb, pb_tb_cm: tinggi, cara_ukur: 'BERDIRI' });
    assert.equal(r.standar, 'WHO2007');
    assert.equal(z(r, 'tb_u'), 0);
    assert.equal(z(r, 'imt_u'), 0);
  }
});

test('tabel sederhana WHO BB/U 12 bulan cocok (L −2 SD 7,7 · median 9,6 · +2 SD 12,0 kg; P median 8,9 kg)', () => {
  const hari = Math.round(12 * HARI_PER_BULAN);
  const zl = (bb) => z(hit({ jenis_kelamin: 'L', umur_hari: hari, bb_kg: bb }), 'bb_u');
  assert.ok(Math.abs(zl(9.6)) < 0.05);
  assert.ok(Math.abs(zl(7.7) + 2) < 0.08);
  assert.ok(Math.abs(zl(12.0) - 2) < 0.08);
  assert.ok(Math.abs(z(hit({ jenis_kelamin: 'P', umur_hari: hari, bb_kg: 8.9 }), 'bb_u')) < 0.06);
});

test('penyesuaian WHO untuk |z| > 3 (indikator berbasis berat) — PB/U tidak disesuaikan', () => {
  const lms = T.bb_u.lms[1][500];
  const sd2 = nilaiPadaZ(lms, 2);
  const sd3 = nilaiPadaZ(lms, 3);
  const sdm2 = nilaiPadaZ(lms, -2);
  const sdm3 = nilaiPadaZ(lms, -3);
  // y = SD3 + 0,5·(SD3 − SD2) → z 3,5 (bukan z LMS murni)
  const y = sd3 + 0.5 * (sd3 - sd2);
  assert.ok(Math.abs(zLmsDisesuaikan(y, lms) - 3.5) < 1e-9);
  assert.notEqual(Math.round(zLms(y, lms) * 100), 350);
  assert.equal(z(hit({ jenis_kelamin: 'L', umur_hari: 500, bb_kg: y }), 'bb_u'), 3.5);
  const yb = sdm3 - 1.5 * (sdm2 - sdm3);
  assert.equal(z(hit({ jenis_kelamin: 'L', umur_hari: 500, bb_kg: yb }), 'bb_u'), -4.5);
  // PB/U: L = 1 → rumus LMS biasa walau |z| > 3
  const tl = T.tb_u.lms[2][300];
  const pb = nilaiPadaZ(tl, -4);
  assert.equal(z(hit({ jenis_kelamin: 'P', umur_hari: 300, pb_tb_cm: pb, cara_ukur: 'TERLENTANG' }), 'tb_u'), -4);
});

test('nilai uji paket resmi WHO anthro & anthroplus', () => {
  // anthro test-zscore-weight-for-age: BB 17 kg, P, 1522 hari → 0,24
  assert.equal(z(hit({ jenis_kelamin: 'P', umur_hari: 1522, bb_kg: 17 }), 'bb_u'), 0.24);
  // anthro test-zscores: PB 72,86 cm terlentang, L, 987 hari → dikoreksi −0,7 → z −6,09 & ditandai tidak wajar
  const r = hit({ jenis_kelamin: 'L', umur_hari: 987, pb_tb_cm: 72.86, cara_ukur: 'TERLENTANG' });
  assert.equal(r.pb_tb_koreksi_cm, 72.16);
  assert.equal(z(r, 'tb_u'), -6.09);
  assert.equal(r.indikator.tb_u.flag, true);
  assert.ok(r.peringatan.some((p) => p.includes('di luar rentang wajar')));
  // anthro test-zscore-length-for-age: PB 50 cm, L, 44 hari → ((50/56.4833) − 1)/0.03492
  assert.equal(z(hit({ jenis_kelamin: 'L', umur_hari: 44, pb_tb_cm: 50, cara_ukur: 'TERLENTANG' }), 'tb_u'), r2((50 / 56.4833 - 1) / 0.03492));
  // anthroplus test-zscores "age ~ 60 months"
  for (const [bln, tb, bb, ewfa, ebfa, ehfa] of [[60.32, 113.8, 18.7, 0.21, -0.58, 0.96], [60.911701, 113.6, 20.5, 0.79, 0.42, 0.85]]) {
    const h = hit({ jenis_kelamin: 'P', umur_hari: bln * HARI_PER_BULAN, bb_kg: bb, pb_tb_cm: tb, cara_ukur: 'BERDIRI' });
    assert.equal(z(h, 'bb_u'), ewfa);
    assert.equal(z(h, 'imt_u'), ebfa);
    assert.equal(z(h, 'tb_u'), ehfa);
  }
});

test('cocok dengan z-skor survei WHO 2007 (anthroplus survey_who2007_z.csv, sampel 21 baris)', () => {
  // [sex, umur bulan, bb, tb, edema, z TB/U, z BB/U, z IMT/U]
  const SAMPEL = [
    [1, 166.59, 50.7, 153.7, 'n', -1.13, null, 0.94], [2, 156.72, 52, 157.8, 'n', 0.17, null, 0.71], [1, 118.04, 29.4, 141.2, 'n', 0.68, -0.26, -1.09],
    [2, 163.79, 72.6, 170.4, 'n', 1.67, null, 1.62], [1, 172.83, 49.9, 172.1, 'n', 0.82, null, -1.24], [1, 86.96, 27.6, 125.2, 'n', 0.39, 1.12, 1.26],
    [1, 115.89, 37.7, 146.2, 'n', 1.63, 1.32, 0.71], [1, 111.42, 31.8, 131.2, 'n', -0.47, 0.59, 1.18], [1, 84.92, 24.1, 119, 'n', -0.6, 0.31, 0.97],
    [2, 158.88, 50.2, 165.3, 'n', 1.14, null, -0.25], [1, 131.29, 29.8, 134.9, 'n', -1.17, null, -0.3], [1, 176.11, 51.9, 169.4, 'n', 0.27, null, -0.66],
    [1, 208.16, 92, 183.8, 'n', 1.08, null, 1.67], [1, 208.47, 68.2, 156.5, 'n', -2.52, null, 1.79], [2, 80.88, 26.9, 124.6, 'n', 0.98, 1.3, 1.06],
    [1, 208.93, 76.7, 172.3, 'n', -0.45, null, 1.33], [2, 223.98, 80.7, 165.3, 'n', 0.33, null, 1.98], [1, 84.3, 19.8, 115.2, 'n', -1.26, -1.11, -0.42],
    [2, 165.44, 99.5, 171.1, 'n', 1.71, null, 2.95], [2, 145.75, 55.8, 170.3, 'n', 2.66, null, 0.44], [1, 74.13, 23.3, 124.3, 'n', 1.46, 0.79, -0.19],
  ];
  for (const [sex, bln, bb, tb, oed, hfa, wfa, bfa] of SAMPEL) {
    const h = hit({ jenis_kelamin: sex, umur_hari: bln * HARI_PER_BULAN, bb_kg: bb, pb_tb_cm: tb, edema: oed === 'y' });
    assert.equal(z(h, 'tb_u'), hfa, `TB/U ${bln}`);
    assert.equal(z(h, 'bb_u'), wfa, `BB/U ${bln}`);
    assert.equal(z(h, 'imt_u'), bfa, `IMT/U ${bln}`);
  }
});

test('koreksi cara ukur ±0,7 cm & pilihan tabel BB/PB vs BB/TB', () => {
  const a = hit({ jenis_kelamin: 'P', umur_hari: 400, pb_tb_cm: 75, cara_ukur: 'BERDIRI', bb_kg: 9 });
  assert.equal(a.koreksi_cm, 0.7);
  assert.equal(a.pb_tb_koreksi_cm, 75.7);
  const b = hit({ jenis_kelamin: 'P', umur_hari: 900, pb_tb_cm: 90, cara_ukur: 'TERLENTANG', bb_kg: 12 });
  assert.equal(b.koreksi_cm, -0.7);
  assert.equal(b.pb_tb_koreksi_cm, 89.3);
  // < 9 bulan berdiri → tidak dikoreksi + peringatan
  const c = hit({ jenis_kelamin: 'L', umur_hari: 200, pb_tb_cm: 66, cara_ukur: 'BERDIRI' });
  assert.equal(c.koreksi_cm, 0);
  assert.ok(c.peringatan.some((p) => p.includes('< 9 bulan')));
  // BB/PB umur 730 hari memakai tabel PB; 731 hari tabel TB (median berbeda pada tinggi sama)
  const pb = hit({ jenis_kelamin: 'L', umur_hari: 730, pb_tb_cm: 85, cara_ukur: 'TERLENTANG', bb_kg: 11.5 });
  const tb = hit({ jenis_kelamin: 'L', umur_hari: 731, pb_tb_cm: 85.7, cara_ukur: 'TERLENTANG', bb_kg: 11.5 });
  const zPb = zLmsDisesuaikan(11.5, T.bb_pb.lms[1][Math.round((85 - 45) * 10)]);
  const zTb = zLmsDisesuaikan(11.5, T.bb_tb.lms[1][Math.round((85 - 65) * 10)]);
  assert.equal(z(pb, 'bb_tb'), r2(zPb));
  assert.equal(z(tb, 'bb_tb'), r2(zTb));
  // Interpolasi per 0,1 cm: 72,15 cm = rata-rata LMS 72,1 & 72,2
  const lo = T.bb_pb.lms[2][Math.round((72.1 - 45) * 10)];
  const hi = T.bb_pb.lms[2][Math.round((72.2 - 45) * 10)];
  const mid = [0, 1, 2].map((i) => (lo[i] + hi[i]) / 2);
  const zi = hit({ jenis_kelamin: 'P', umur_hari: 300, pb_tb_cm: 72.15, cara_ukur: 'TERLENTANG', bb_kg: 8.4 });
  assert.equal(z(zi, 'bb_tb'), r2(zLmsDisesuaikan(8.4, mid)));
  // Di luar rentang tabel BB/PB → null + peringatan
  const luar = hit({ jenis_kelamin: 'P', umur_hari: 30, pb_tb_cm: 44, cara_ukur: 'TERLENTANG', bb_kg: 2.2 });
  assert.equal(z(luar, 'bb_tb'), null);
  assert.ok(luar.peringatan.some((p) => p.includes('45–110')));
});

test('edema: z-skor berbasis berat tidak dihitung, gizi buruk ditetapkan', () => {
  const h = hit({ jenis_kelamin: 'L', umur_hari: 500, bb_kg: 9, pb_tb_cm: 78, cara_ukur: 'TERLENTANG', edema: true });
  assert.equal(z(h, 'bb_u'), null);
  assert.equal(z(h, 'bb_tb'), null);
  assert.equal(z(h, 'imt_u'), null);
  assert.notEqual(z(h, 'tb_u'), null);
  assert.equal(h.status.gizi_buruk, true);
});

test('kategori Permenkes 2/2020 pada batas (−3, −2, +1, +2, +3)', () => {
  const k = (ind, kel, v) => kategori(ind, kel, v)?.kode ?? null;
  assert.equal(k('bb_u', 'BALITA', -3.01), 'SANGAT_KURANG');
  assert.equal(k('bb_u', 'BALITA', -3), 'KURANG');
  assert.equal(k('bb_u', 'BALITA', -2), 'NORMAL');
  assert.equal(k('bb_u', 'BALITA', 1), 'NORMAL');
  assert.equal(k('bb_u', 'BALITA', 1.01), 'RISIKO_LEBIH');
  assert.equal(k('tb_u', 'BALITA', -2.01), 'PENDEK');
  assert.equal(k('tb_u', 'BALITA', 3), 'NORMAL');
  assert.equal(k('tb_u', 'BALITA', 3.01), 'TINGGI');
  assert.equal(k('bb_tb', 'BALITA', -3.5), 'GIZI_BURUK');
  assert.equal(k('bb_tb', 'BALITA', -2.5), 'GIZI_KURANG');
  assert.equal(k('bb_tb', 'BALITA', 1.5), 'RISIKO_GIZI_LEBIH');
  assert.equal(k('bb_tb', 'BALITA', 2), 'RISIKO_GIZI_LEBIH');
  assert.equal(k('bb_tb', 'BALITA', 2.5), 'GIZI_LEBIH');
  assert.equal(k('bb_tb', 'BALITA', 3.01), 'OBESITAS');
  assert.equal(k('imt_u', 'ANAK', 1.5), 'GIZI_LEBIH');
  assert.equal(k('imt_u', 'ANAK', 2.01), 'OBESITAS');
  assert.equal(k('imt_u', 'ANAK', -3.01), 'GIZI_BURUK');
  assert.equal(k('bb_u', 'ANAK', -2.5), null, 'BB/U > 5 th tanpa kategori');
  assert.match(KATEGORI['tb_u.ANAK'].sumber, /ACUAN/);
});

test('status stunting/wasting/underweight & batas umur', () => {
  const lms = T.tb_u.lms[2][Math.round(24.5 * HARI_PER_BULAN)];
  const pendek = nilaiPadaZ(lms, -2.5);
  const h = hit({ jenis_kelamin: 'P', umur_hari: Math.round(24.5 * HARI_PER_BULAN), pb_tb_cm: pendek, cara_ukur: 'BERDIRI', bb_kg: 9.5 });
  assert.equal(h.indikator.tb_u.kategori.kode, 'PENDEK');
  assert.equal(h.status.stunting, true);
  assert.equal(h.standar, 'WHO2006');
  assert.equal(hit({ jenis_kelamin: 'L', umur_hari: 1826, bb_kg: 18 }).standar, 'WHO2006');
  assert.equal(hit({ jenis_kelamin: 'L', umur_hari: 1827, bb_kg: 18 }).standar, 'WHO2007');
  const tua = hit({ jenis_kelamin: 'L', umur_hari: 229 * HARI_PER_BULAN + 1, bb_kg: 60 });
  assert.equal(tua.standar, null);
  assert.ok(tua.peringatan.length);
  assert.equal(hit({ jenis_kelamin: null, umur_hari: 100, bb_kg: 5 }).indikator.bb_u, null);
  // LiLA < 11,5 cm (6–59 bln) → gizi buruk
  assert.equal(hit({ jenis_kelamin: 'L', umur_hari: 400, lila_cm: 11 }).status.gizi_buruk, true);
  assert.equal(hit({ jenis_kelamin: 'L', umur_hari: 60, lila_cm: 9 }).indikator.lila_u, null, 'LiLA/U mulai 91 hari');
});

test('umur hari & kurva SD', () => {
  assert.equal(umurHari('2024-01-01', '2024-12-31'), 365);
  assert.equal(umurHari('2024-03-10', '2024-03-09'), null);
  const k = kurva('bb_u', 'L', { sampaiBulan: 120 });
  assert.equal(k[0].x, 0);
  assert.equal(k[0].sd['0'], 3.35);
  assert.ok(k.find((t) => t.x === 120));
  assert.ok(!k.find((t) => t.x === 121));
  for (const t of k) assert.ok(t.sd['-3'] < t.sd['-2'] && t.sd['-2'] < t.sd['0'] && t.sd['0'] < t.sd['2'] && t.sd['2'] < t.sd['3']);
  const kt = kurva('bb_tb', 'P', { ukur: 'TB' });
  assert.equal(kt[0].x, 65);
  assert.equal(kt[kt.length - 1].x, 120);
  assert.equal(kurva('lk_u', 'P', { sampaiBulan: 120 }).at(-1).x, 60);
});

// -----------------------------------------------------------------------------
// SKRINING SDIDTK (Permenkes 66/2014)
// -----------------------------------------------------------------------------
const butir = (n, domain = 'GERAK_KASAR') => Array.from({ length: n }, (_, i) => ({ nomor: i + 1, domain }));
const jawab = (nYa, n = 10) => Object.fromEntries(Array.from({ length: n }, (_, i) => [String(i + 1), i < nYa]));

test('KPSP: umur dibulatkan (≥ 16 hari), kelompok jadwal & interpretasi S/M/P', () => {
  assert.equal(umurBulanKpsp('2025-01-10', '2025-04-25'), 3, '3 bln 15 hari → 3');
  assert.equal(umurBulanKpsp('2025-01-10', '2025-04-26'), 4, '3 bln 16 hari → 4');
  assert.equal(umurBulanKpsp('2025-01-31', '2025-03-16'), 2, '1 bln (31 Jan → 28 Feb) + 16 hari → 2');
  assert.equal(umurBulanKpsp('2025-01-31', '2025-03-15'), 1, '1 bln + 15 hari → 1');
  assert.equal(kelompokKpsp(7), 6);
  assert.equal(kelompokKpsp(9), 9);
  assert.equal(kelompokKpsp(26), 24);
  assert.equal(kelompokKpsp(2), null);
  assert.equal(kelompokKpsp(73), null);
  const it = butir(10);
  assert.equal(nilaiSkrining('KPSP', { jawaban: jawab(10), items: it }).hasil, 'SESUAI');
  assert.equal(nilaiSkrining('KPSP', { jawaban: jawab(9), items: it }).hasil, 'SESUAI');
  assert.equal(nilaiSkrining('KPSP', { jawaban: jawab(8), items: it }).hasil, 'MERAGUKAN');
  assert.equal(nilaiSkrining('KPSP', { jawaban: jawab(7), items: it }).hasil, 'MERAGUKAN');
  const p = nilaiSkrining('KPSP', { jawaban: jawab(6), items: it });
  assert.equal(p.hasil, 'PENYIMPANGAN');
  assert.equal(p.rujuk, true);
  assert.equal(p.rincian.tidak_per_domain.GERAK_KASAR, 4);
  // KPSP ulang 2 minggu tetap 7–8 → P
  const ulang = nilaiSkrining('KPSP', { jawaban: jawab(8), items: it, ulangMeragukan: true });
  assert.equal(ulang.hasil, 'PENYIMPANGAN');
  assert.equal(ulang.rincian.ulang_tetap_meragukan, true);
  // belum lengkap
  assert.ok(nilaiSkrining('KPSP', { jawaban: { 1: true }, items: it }).galat.jawaban);
  // mode ringkas (butir kelompok belum ada di master)
  assert.equal(nilaiSkrining('KPSP', { jawaban: { jumlah_ya: 7 } }).hasil, 'MERAGUKAN');
  assert.equal(nilaiSkrining('KPSP', { jawaban: { jumlah_ya: 6, tidak_per_domain: { GERAK_HALUS: 3, BICARA_BAHASA: 1 } } }).hasil, 'PENYIMPANGAN');
  assert.ok(nilaiSkrining('KPSP', { jawaban: { jumlah_ya: 6, tidak_per_domain: { GERAK_HALUS: 1 } } }).galat, 'rincian Tidak harus cocok');
  assert.ok(nilaiSkrining('KPSP', { jawaban: { jumlah_ya: 11 } }).galat);
});

test('TDD, TDL, KMME, CHAT, GPPH sesuai interpretasi Permenkes 66/2014', () => {
  assert.equal(kelompokTdd(5), '0-6');
  assert.equal(kelompokTdd(6), '6-9');
  assert.equal(kelompokTdd(30), '24-36');
  assert.equal(kelompokTdd(40), '36+');
  assert.equal(nilaiSkrining('TDD', { jawaban: jawab(4, 4), items: butir(4, null) }).hasil, 'NORMAL');
  assert.equal(nilaiSkrining('TDD', { jawaban: jawab(3, 4), items: butir(4, null) }).hasil, 'KEMUNGKINAN_GANGGUAN');
  // TDL: baris ke-3 terlihat = normal; < 3 pada salah satu mata = kemungkinan gangguan
  assert.equal(nilaiSkrining('TDL', { jawaban: { kanan: 4, kiri: 3 } }).hasil, 'NORMAL');
  const tdl = nilaiSkrining('TDL', { jawaban: { kanan: 4, kiri: 2 } });
  assert.equal(tdl.hasil, 'KEMUNGKINAN_GANGGUAN');
  assert.equal(tdl.rincian.mata_terganggu, 'KIRI');
  assert.ok(nilaiSkrining('TDL', { jawaban: { kanan: 5 } }).galat);
  // KMME: 0 Ya normal · 1 Ya konseling · ≥ 2 Ya rujuk
  const k12 = butir(12, null);
  const kmme = (n) => nilaiSkrining('KMME', { jawaban: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [String(i + 1), i < n])), items: k12 });
  assert.equal(kmme(0).hasil, 'NORMAL');
  assert.equal(kmme(1).hasil, 'KEMUNGKINAN_MASALAH');
  assert.equal(kmme(1).rujuk, false);
  assert.equal(kmme(2).hasil, 'KEMUNGKINAN_MASALAH_RUJUK');
  assert.equal(kmme(2).rujuk, true);
  // CHAT
  const semuaYa = Object.fromEntries(['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'B1', 'B2', 'B3', 'B4', 'B5'].map((k) => [k, true]));
  assert.equal(nilaiSkrining('CHAT', { jawaban: semuaYa }).hasil, 'NORMAL');
  assert.equal(nilaiSkrining('CHAT', { jawaban: { ...semuaYa, A5: false, A7: false, B2: false, B3: false, B4: false } }).hasil, 'RISIKO_TINGGI');
  assert.equal(nilaiSkrining('CHAT', { jawaban: { ...semuaYa, A7: false, B4: false } }).hasil, 'RISIKO_RENDAH');
  assert.equal(nilaiSkrining('CHAT', { jawaban: { ...semuaYa, A1: false, A2: false, B5: false } }).hasil, 'GANGGUAN_LAIN');
  assert.equal(nilaiSkrining('CHAT', { jawaban: { ...semuaYa, A1: false, A2: false } }).hasil, 'NORMAL');
  assert.ok(nilaiSkrining('CHAT', { jawaban: { A1: true } }).galat);
  // GPPH: total ≥ 13 → kemungkinan GPPH
  const g = (arr) => nilaiSkrining('GPPH', { jawaban: Object.fromEntries(arr.map((v, i) => [String(i + 1), v])) });
  assert.equal(g([2, 2, 2, 2, 2, 2, 1, 0, 0, 0]).hasil, 'KEMUNGKINAN_GPPH');
  assert.equal(g([2, 2, 2, 2, 2, 2, 0, 0, 0, 0]).hasil, 'BUKAN_GPPH');
  assert.ok(g([4, 0, 0, 0, 0, 0, 0, 0, 0, 0]).galat);
});

test('rentang umur instrumen & instrumen berlaku', () => {
  assert.equal(cekUmur('CHAT', 18), null);
  assert.ok(cekUmur('CHAT', 40));
  assert.ok(cekUmur('TDL', 30));
  assert.ok(cekUmur('KPSP', 2));
  assert.deepEqual(instrumenBerlaku(20, 20).map((i) => i.jenis), ['KPSP', 'TDD', 'CHAT']);
  assert.deepEqual(instrumenBerlaku(48, 48).map((i) => i.jenis), ['KPSP', 'TDD', 'TDL', 'KMME', 'GPPH']);
  assert.equal(instrumenBerlaku(20, 20).find((i) => i.jenis === 'KPSP').kelompok, '18');
});
