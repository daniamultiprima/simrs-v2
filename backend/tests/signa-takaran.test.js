/**
 * Regresi: signa dengan TAKARAN tertulis ("1x4 mg IV") dulu dibaca sebagai 4 SEDIAAN → CDSS menghitung
 * 4 × 4 mg = 16 mg (peringatan palsu "melebihi maksimum" yang kini MEMBLOKIR resep), eMAR menjadwalkan
 * 4 ampul per dosis, UDD menyiapkan 4 ampul, dan SATUSEHAT mengirim doseQuantity 4 ampul.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSigna, jumlahSediaanPerDosis, kekuatanMg } from '../src/modules/emar/signa.js';
import { parseSigna as parseSignaFhir } from '../src/modules/satusehat/bundle.builder.js';

test('parseSigna: angka + satuan massa = takaran mg, bukan jumlah sediaan', () => {
  const s = parseSigna('1x4 mg IV bila mual');
  assert.equal(s.perHari, 1);
  assert.equal(s.jumlahPerDosis, null);
  assert.equal(s.dosisMg, 4);
  assert.equal(s.satuanDosis, 'mg');
  assert.equal(parseSigna('2x500mg').dosisMg, 500);
  assert.equal(parseSigna('1x1 g').dosisMg, 1000);
  assert.equal(parseSigna('1x250 mcg').dosisMg, 0.25);
});

test('parseSigna: pola jumlah sediaan lama tetap sama', () => {
  assert.equal(parseSigna('3x1').jumlahPerDosis, 1);
  assert.equal(parseSigna('3 x 1 tab sesudah makan').jumlahPerDosis, 1);
  assert.equal(parseSigna('3 x 1/2').jumlahPerDosis, 0.5);
  assert.equal(parseSigna('2dd1').jumlahPerDosis, 1);
  assert.equal(parseSigna('3x1 gelas').jumlahPerDosis, 1, '"g" di awal kata lain bukan gram');
  assert.equal(parseSigna('1x1 malam').jam[0], '21:00');
  assert.equal(parseSigna('3x1 tab').dosisMg, null);
});

test('parseSigna: takaran volume/IU tidak ditebak menjadi jumlah sediaan', () => {
  const s = parseSigna('3x5 ml');
  assert.equal(s.jumlahPerDosis, null);
  assert.equal(s.dosisMg, null);
  assert.equal(s.satuanDosis, 'ml');
  assert.equal(s.takaran, 5);
  assert.equal(jumlahSediaanPerDosis(s, '125 mg/5 mL'), null);
  assert.equal(jumlahSediaanPerDosis(parseSigna('3x10 unit'), '100 IU/mL'), null);
});

test('jumlahSediaanPerDosis: mg → jumlah ampul/tablet dari kekuatan', () => {
  assert.equal(jumlahSediaanPerDosis(parseSigna('1x4 mg'), '4 mg/2 mL'), 1);
  assert.equal(jumlahSediaanPerDosis(parseSigna('1x8 mg'), '4 mg/2 mL'), 2);
  assert.equal(jumlahSediaanPerDosis(parseSigna('2x250 mg'), '500 mg'), 0.5);
  assert.equal(jumlahSediaanPerDosis(parseSigna('3x1'), '500 mg'), 1);
  assert.equal(jumlahSediaanPerDosis(parseSigna('1x4 mg'), null), null, 'kekuatan tak diketahui → tidak menebak');
  assert.equal(kekuatanMg('4 mg/2 mL'), 4);
  assert.equal(kekuatanMg('1 g'), 1000);
});

test('SATUSEHAT parseSigna: takaran tertulis → kode UCUM', () => {
  assert.deepEqual(parseSignaFhir('1x4 mg IV'), { frekuensi: 1, dosis: 4, satuan: 'mg' });
  assert.deepEqual(parseSignaFhir('3x5 ml'), { frekuensi: 3, dosis: 5, satuan: 'mL' });
  assert.deepEqual(parseSignaFhir('3x1 tab'), { frekuensi: 3, dosis: 1 });
  assert.deepEqual(parseSignaFhir('3 X 1/2'), { frekuensi: 3, dosis: 0.5 });
});
