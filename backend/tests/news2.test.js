/**
 * Uji unit perhitungan NEWS2.  Jalankan:  npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hitungNews2, risikoNews2 } from '../src/modules/rme/ews.js';

test('pasien normal → skor 0, risiko rendah', () => {
  const r = hitungNews2({ respirasi: 16, spo2: 98, sistolik: 120, nadi: 75, kesadaran: 'ALERT', suhu: 36.8 });
  assert.equal(r.skor, 0);
  assert.equal(r.risiko, 'RENDAH');
  assert.equal(r.lengkap, true);
});

test('satu parameter bernilai 3 → rendah-sedang', () => {
  const r = hitungNews2({ respirasi: 26, spo2: 98, sistolik: 120, nadi: 75, kesadaran: 'ALERT', suhu: 37 });
  assert.equal(r.skor, 3);
  assert.equal(r.risiko, 'RENDAH_SEDANG');
});

test('sepsis-like → risiko tinggi', () => {
  // RR 24 (2) + SpO2 93 (2) + O2 (2) + sistolik 95 (2) + nadi 125 (2) + alert (0) + suhu 39.5 (2) = 12
  const r = hitungNews2({ respirasi: 24, spo2: 93, oksigen_tambahan: true, sistolik: 95, nadi: 125, kesadaran: 'ALERT', suhu: 39.5 });
  assert.equal(r.skor, 12);
  assert.equal(r.risiko, 'TINGGI');
});

test('skor 5–6 → sedang', () => {
  // RR 22 (2) + SpO2 95 (1) + sistolik 105 (1) + nadi 100 (1) = 5
  const r = hitungNews2({ respirasi: 22, spo2: 95, sistolik: 105, nadi: 100, kesadaran: 'ALERT', suhu: 37 });
  assert.equal(r.skor, 5);
  assert.equal(r.risiko, 'SEDANG');
});

test('batas-batas nilai', () => {
  assert.equal(hitungNews2({ respirasi: 8 }).rincian.respirasi, 3);
  assert.equal(hitungNews2({ respirasi: 9 }).rincian.respirasi, 1);
  assert.equal(hitungNews2({ respirasi: 20 }).rincian.respirasi, 0);
  assert.equal(hitungNews2({ sistolik: 220 }).rincian.sistolik, 3);
  assert.equal(hitungNews2({ sistolik: 219 }).rincian.sistolik, 0);
  assert.equal(hitungNews2({ nadi: 131 }).rincian.nadi, 3);
  assert.equal(hitungNews2({ suhu: 35.0 }).rincian.suhu, 3);
  assert.equal(hitungNews2({ suhu: 39.1 }).rincian.suhu, 2);
  assert.equal(hitungNews2({ kesadaran: 'CONFUSION' }).rincian.kesadaran, 3);
});

test('tanpa parameter → skor null', () => {
  const r = hitungNews2({});
  assert.equal(r.skor, null);
  assert.equal(r.risiko, null);
  assert.equal(risikoNews2(null), null);
});
