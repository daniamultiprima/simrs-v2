/**
 * Uji rumus USG (fungsi murni, tanpa DB) — modules/usg/usg.rumus.js, usg.teks.js, satusehat-usg.js.
 *   node --test tests/usg-rumus.test.js
 * Nilai rujukan: Hadlock 1991 (abstrak: 35 g pada 10 minggu, 3.619 g pada 40 minggu), Robinson 1975,
 * Hadlock 1984/1985, INTERGROWTH-21st 2014 (z = 0 pada rerata), ACOG CO 700.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ukDariCrl, ukHadlock, ukKomposit, taksiranBeratJanin, tbjRerataHadlock, persentilTbj, tbjPadaPersentil, ig21Parameter,
  persentilBiometri, biometriPadaPersentil, ambangKoreksiHari, volumeEllipsoid, normalCdf, hitungObstetri, hitungGinekologi,
  hitungAbdomen, hitungUsg, teksUk, trimesterDariHari,
} from '../src/modules/usg/usg.rumus.js';
import { ringkasanUsg, ringkasanPendek } from '../src/modules/usg/usg.teks.js';
import { observasiUsg, LOINC_USG } from '../src/modules/usg/satusehat-usg.js';

const dekat = (a, b, tol, pesan) => assert.ok(Math.abs(a - b) <= tol, `${pesan ?? ''} ${a} ≈ ${b} ± ${tol}`);

test('UK dari CRL (Robinson 1975) & batas 84 mm', () => {
  assert.equal(ukDariCrl(45), 78); // 8,052·√45 + 23,73 = 77,74 → 11+1
  assert.equal(ukDariCrl(10), Math.round(8.052 * Math.sqrt(10) + 23.73));
  assert.equal(ukDariCrl(85), null);
  assert.equal(ukDariCrl(null), null);
  assert.equal(teksUk(78), '11+1');
});

test('UK Hadlock 1984 per parameter & komposit', () => {
  assert.equal(ukHadlock('bpd', 90), Math.round((9.54 + 1.482 * 9 + 0.1676 * 81) * 7));
  assert.equal(ukHadlock('hc', 325), Math.round((8.96 + 0.54 * 32.5 + 0.0003 * 32.5 ** 3) * 7));
  assert.equal(ukHadlock('ac', 330), Math.round((8.14 + 0.753 * 33 + 0.0036 * 33 * 33) * 7));
  assert.equal(ukHadlock('fl', 70), Math.round((10.35 + 2.46 * 7 + 0.17 * 49) * 7));
  assert.equal(ukHadlock('fl', 200), null);
  const k = ukKomposit({ bpd_mm: 90, hc_mm: 325, ac_mm: 330, fl_mm: 70 });
  assert.equal(k.hari, Math.round((10.85 + 0.06 * 32.5 * 7 + 0.67 * 9 + 0.168 * 33) * 7));
  assert.match(k.metode, /BPD-HC-AC-FL/);
  const r = ukKomposit({ hc_mm: 325, fl_mm: 70 });
  assert.equal(r.hari, Math.round((ukHadlock('hc', 325) + ukHadlock('fl', 70)) / 2));
  assert.match(r.metode, /Rerata/);
});

test('TBJ Hadlock 1985 — model sesuai parameter tersedia', () => {
  const t4 = taksiranBeratJanin({ bpd_mm: 90, hc_mm: 325, ac_mm: 330, fl_mm: 70 });
  assert.equal(t4.gram, Math.round(10 ** (1.3596 - 0.00386 * 33 * 7 + 0.0064 * 32.5 + 0.00061 * 9 * 33 + 0.0424 * 33 + 0.174 * 7)));
  dekat(t4.gram, 2981, 1);
  assert.match(taksiranBeratJanin({ hc_mm: 325, ac_mm: 330, fl_mm: 70 }).metode, /HC-AC-FL/);
  assert.match(taksiranBeratJanin({ bpd_mm: 90, ac_mm: 330, fl_mm: 70 }).metode, /BPD-AC-FL/);
  assert.match(taksiranBeratJanin({ ac_mm: 330, fl_mm: 70 }).metode, /AC-FL/);
  assert.equal(taksiranBeratJanin({ hc_mm: 325, fl_mm: 70 }), null); // AC wajib
});

test('Standar TBJ Hadlock 1991 (rerata & persentil)', () => {
  dekat(tbjRerataHadlock(40), 3619, 2, '40 mg');
  dekat(tbjRerataHadlock(10), 35, 0.5, '10 mg');
  assert.equal(tbjRerataHadlock(41), null);
  const p = persentilTbj(Math.round(tbjRerataHadlock(30)), 210);
  dekat(p.p, 50, 0.2, 'p50');
  // p10 = rerata × (1 − 1,2816 × 0,127)
  assert.equal(tbjPadaPersentil(30, 10), Math.round(tbjRerataHadlock(30) * (1 - 1.281552 * 0.127)));
  const kecil = persentilTbj(tbjPadaPersentil(30, 10) - 5, 210);
  assert.ok(kecil.p < 10);
});

test('INTERGROWTH-21st: z = 0 pada rerata, batas 14–40 minggu, kurva p10 < p50 < p90', () => {
  for (const prm of ['hc', 'bpd', 'ac', 'fl']) {
    for (const mg of [14, 20, 28, 36, 40]) {
      const r = ig21Parameter(prm, mg);
      assert.ok(r.sd > 0, `${prm} ${mg}`);
      assert.equal(persentilBiometri(prm, r.rerata, mg * 7).p, 50);
      assert.ok(biometriPadaPersentil(prm, mg, 10) < biometriPadaPersentil(prm, mg, 50));
      assert.ok(biometriPadaPersentil(prm, mg, 90) > biometriPadaPersentil(prm, mg, 50));
    }
  }
  assert.equal(ig21Parameter('hc', 13), null);
  assert.equal(ig21Parameter('hc', 41), null);
  // Koefisien HC (Papageorghiou 2014): rerata 20 mg = −28,2849 + 1,69267·400 − 0,397485·400·ln20
  dekat(ig21Parameter('hc', 20).rerata, -28.2849 + 1.69267 * 400 - 0.397485 * 400 * Math.log(20), 1e-9);
  dekat(normalCdf(1.959964), 0.975, 1e-6);
});

test('Ambang koreksi HPL (ACOG CO 700)', () => {
  assert.equal(ambangKoreksiHari(8 * 7 + 6), 5);
  assert.equal(ambangKoreksiHari(9 * 7), 7);
  assert.equal(ambangKoreksiHari(15 * 7 + 6), 7);
  assert.equal(ambangKoreksiHari(16 * 7), 10);
  assert.equal(ambangKoreksiHari(22 * 7), 14);
  assert.equal(ambangKoreksiHari(28 * 7), 21);
});

test('hitungObstetri: TM1 tanpa HPHT → saran HPL dari USG', () => {
  const h = hitungObstetri({ lokasi: 'INTRAUTERIN', janin: [{ crl_mm: 45, djj: 160, aktivitas_jantung: 'ADA' }] }, { tanggal: '2026-11-29' });
  assert.equal(h.uk_usg_hari, 78);
  assert.equal(h.hpl_usg, '2027-06-19'); // 2026-11-29 + (280 − 78) hari
  assert.equal(h.koreksi.saran, true);
  assert.match(h.koreksi.alasan, /HPHT tidak diketahui/);
  assert.equal(h.trimester, 1);
});

test('hitungObstetri: selisih > ambang → saran koreksi; HPL dasar USG → tidak diubah', () => {
  // HPHT memberi 10+0 (70 hari); CRL 45 mm = 78 hari → selisih +8 > 7.
  const ctx = { tanggal: '2026-11-29', hpht: '2026-09-20' };
  const h = hitungObstetri({ janin: [{ crl_mm: 45 }] }, ctx);
  assert.equal(h.uk_hpht_hari, 70);
  assert.equal(h.selisih_hari, 8);
  assert.equal(h.koreksi.saran, true);
  const h2 = hitungObstetri({ janin: [{ crl_mm: 45 }] }, { ...ctx, hplAcuan: h.hpl_usg, hplDasar: 'USG' });
  assert.equal(h2.koreksi.saran, false);
  assert.equal(h2.uk_acuan_hari, 78);
});

test('hitungObstetri: TBJ < p10, oligohidramnion, previa, serviks pendek, bradikardia', () => {
  // UK acuan 32+0 (224 hari).
  const hpl = '2027-01-24';
  const tanggal = '2026-11-29'; // 280 − 56 = 224
  const kecil = { bpd_mm: 75, hc_mm: 270, ac_mm: 240, fl_mm: 55, djj: 100, presentasi: 'KEPALA' };
  const h = hitungObstetri({ janin: [kecil], cairan: { afi_q1: 1, afi_q2: 1, afi_q3: 1, afi_q4: 1.5 }, plasenta: { menutupi_ostium: true } }, { tanggal, hplAcuan: hpl, hplDasar: 'HPHT' });
  assert.equal(h.uk_acuan_hari, 224);
  assert.ok(h.janin[0].tbj.gram > 0);
  const kode = h.flags.map((f) => f.kode);
  assert.ok(kode.includes('KMK') || kode.includes('TBJ_P3'), kode.join());
  assert.ok(kode.includes('OLIGO'));
  assert.ok(kode.includes('PREVIA'));
  assert.ok(kode.includes('BRADIKARDIA'));
  assert.equal(h.afi_cm, 4.5);
  const s = hitungObstetri({ janin: [{ bpd_mm: 48 }], serviks: { panjang_mm: 20 } }, { tanggal, hplAcuan: '2027-04-04' }); // 20+0
  assert.ok(s.flags.some((f) => f.kode === 'SERVIKS_PENDEK'));
});

test('hitungObstetri: kembar — diskordansi & monokorion; kehamilan gagal', () => {
  const tanggal = '2026-11-29';
  const h = hitungObstetri(
    { korionisitas: 'MCDA', janin: [{ bpd_mm: 75, hc_mm: 280, ac_mm: 270, fl_mm: 58 }, { bpd_mm: 70, hc_mm: 255, ac_mm: 215, fl_mm: 50, sdp_cm: 1.5 }] },
    { tanggal, hplAcuan: '2027-01-24' },
  );
  assert.ok(h.diskordansi_persen >= 25, String(h.diskordansi_persen));
  const kode = h.flags.map((f) => f.kode);
  assert.ok(kode.includes('DISKORDANSI'));
  assert.ok(kode.includes('MONOKORION'));
  assert.ok(kode.includes('OLIGO'));
  const g = hitungObstetri({ janin: [{ crl_mm: 9, aktivitas_jantung: 'TIDAK_ADA' }] }, { tanggal });
  assert.equal(g.flags[0].kode, 'JANTUNG_TIDAK_ADA');
  assert.equal(g.flags[0].tingkat, 'danger');
});

test('Ginekologi & abdomen: volume ellipsoid & temuan', () => {
  assert.equal(volumeEllipsoid(80, 50, 40), Math.round(0.523 * 80 * 50 * 40 / 100) / 10);
  const g = hitungGinekologi({ menopause: true, perdarahan_pascamenopause: true, uterus: { endometrium_mm: 8 }, ovarium_kanan: { panjang_mm: 40, lebar_mm: 30, ap_mm: 20, folikel: 22 }, ovarium_kiri: { orads: 4 } });
  const kode = g.flags.map((f) => f.kode);
  assert.ok(kode.includes('ENDOMETRIUM_TEBAL'));
  assert.ok(kode.includes('PCOM_KANAN'));
  assert.ok(kode.includes('ORADS_KIRI'));
  assert.equal(g.volume_ovarium_ml.kanan, 12.6);
  const a = hitungAbdomen({ organ: { AORTA: { status: 'ABNORMAL', ukuran_mm: 35 }, LIEN: { status: 'ABNORMAL', ukuran_mm: 150 }, PROSTAT: { status: 'ABNORMAL', panjang_mm: 50, lebar_mm: 50, ap_mm: 40 } } });
  const ka = a.flags.map((f) => f.kode);
  assert.ok(ka.includes('AAA') && ka.includes('SPLENOMEGALI') && ka.includes('PROSTAT_BESAR'));
  assert.deepEqual(hitungUsg('LAINNYA', {}), { flags: [] });
  assert.equal(trimesterDariHari(12 * 7 + 6), 1);
  assert.equal(trimesterDariHari(13 * 7), 2);
  assert.equal(trimesterDariHari(25 * 7), 3);
});

test('Ringkasan teks & builder SATUSEHAT', () => {
  const detail = { janin: [{ label: 'A', bpd_mm: 48, hc_mm: 175, ac_mm: 150, fl_mm: 32, djj: 148, aktivitas_jantung: 'ADA', presentasi: 'KEPALA' }], plasenta: { lokasi: 'POSTERIOR', grade: 1, jarak_ostium_mm: 45 }, cairan: { sdp_cm: 5, kualitatif: 'CUKUP' } };
  const hitung = hitungObstetri(detail, { tanggal: '2026-11-29', hplAcuan: '2027-04-04', hplDasar: 'HPHT', hpht: '2026-06-28' });
  const row = { id: 7, jenis: 'OBSTETRI', status: 'FINAL', waktu: '2026-11-29 10:00:00', cara: 'TRANSABDOMINAL', detail, kesimpulan: 'Janin tunggal hidup sesuai usia kehamilan', trimester: hitung.trimester };
  const r = ringkasanUsg(row, hitung);
  assert.match(r.uraian, /TBJ \d+ g/);
  assert.match(r.uraian, /Plasenta posterior grade I/);
  assert.match(r.kesan, /sesuai usia kehamilan/);
  assert.ok(ringkasanPendek(row, hitung, 120).length <= 120);
  const o = observasiUsg({ usg: row, hitung, subject: { reference: 'Patient/P1' }, encounter: { reference: 'Encounter/E1' } });
  const kode = o.resources.map((x) => x.code.coding[0].code);
  for (const f of ['bpd_mm', 'hc_mm', 'ac_mm', 'fl_mm']) assert.ok(kode.includes(LOINC_USG[f][0]), f);
  assert.ok(kode.includes('11727-5') && kode.includes('11948-7') && kode.includes('11888-5') && kode.includes('11781-2'));
  assert.equal(observasiUsg({ usg: { ...row, status: 'DRAF' }, hitung }).resources.length, 0);
});
