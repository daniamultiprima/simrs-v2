/**
 * Uji unit logika murni skrining gizi (MST, NRS-2002, STRONGkids) & sisa makanan Comstock.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hitungMst,
  hitungNrs2002,
  hitungStrongkids,
  kategoriRisiko,
  ringkasSkrining,
  instrumenDisarankan,
  rataSisa,
  sisaDariKomponen,
  validSisa,
} from '../src/modules/gizi/skrining.js';
import { FORM_TEMPLATES } from '../database/seeds/form-templates.js';

test('MST — skor sesuai Ferguson 1999 (≥ 2 berisiko)', () => {
  assert.equal(hitungMst({ penurunan_bb: 'tidak', nafsu_makan: 'tidak' }), 0);
  assert.equal(hitungMst({ penurunan_bb: 'tidak_yakin', nafsu_makan: 'tidak' }), 2);
  assert.equal(hitungMst({ penurunan_bb: '1-5', nafsu_makan: 'ya' }), 2);
  assert.equal(hitungMst({ penurunan_bb: '>15', nafsu_makan: 'ya' }), 5);
  assert.equal(kategoriRisiko('SKRINING_GIZI_MST', 1).berisiko, false);
  assert.equal(kategoriRisiko('SKRINING_GIZI_MST', 2).berisiko, true);
});

test('NRS-2002 — status gizi + keparahan + usia ≥ 70 (≥ 3 berisiko)', () => {
  assert.equal(hitungNrs2002({ status_gizi: 1, keparahan_penyakit: 1, umur_tahun: 69 }), 2);
  assert.equal(hitungNrs2002({ status_gizi: 1, keparahan_penyakit: 1, umur_tahun: 70 }), 3);
  assert.equal(hitungNrs2002({ status_gizi: 9, keparahan_penyakit: 3, umur_tahun: 80 }), 7, 'komponen dibatasi 0–3');
  assert.equal(kategoriRisiko('SKRINING_GIZI_NRS2002', 2).berisiko, false);
  assert.equal(kategoriRisiko('SKRINING_GIZI_NRS2002', 3).berisiko, true);
});

test('STRONGkids — 0 rendah, 1–3 sedang, 4–5 tinggi', () => {
  assert.equal(hitungStrongkids({}), 0);
  assert.equal(hitungStrongkids({ penyakit: true }), 2);
  assert.equal(hitungStrongkids({ klinis: true, penyakit: true, asupan: true, berat_badan: true }), 5);
  assert.equal(kategoriRisiko('SKRINING_GIZI_STRONGKIDS', 0).risiko, 'RENDAH');
  assert.equal(kategoriRisiko('SKRINING_GIZI_STRONGKIDS', 3).risiko, 'SEDANG');
  assert.equal(kategoriRisiko('SKRINING_GIZI_STRONGKIDS', 4).risiko, 'TINGGI');
});

test('Template formulir skrining: skor opsi & rentang sama dengan kalkulator', () => {
  const tpl = (kode) => FORM_TEMPLATES.find((t) => t.kode === kode);
  for (const kode of ['SKRINING_GIZI_MST', 'SKRINING_GIZI_NRS2002', 'SKRINING_GIZI_STRONGKIDS']) assert.ok(tpl(kode), `${kode} ada`);
  const sk = tpl('SKRINING_GIZI_STRONGKIDS').skema.sections[0];
  const maks = sk.fields.reduce((s, f) => s + Math.max(...f.options.map((o) => o.score ?? 0)), 0);
  assert.equal(maks, 5);
  const nrs = tpl('SKRINING_GIZI_NRS2002').skema.sections.find((s) => s.id === 'nrs2002');
  assert.equal(nrs.fields.reduce((s, f) => s + Math.max(...f.options.map((o) => o.score ?? 0)), 0), 7);
  // Rentang skor template menutup semua kemungkinan skor tanpa celah.
  for (const t of ['SKRINING_GIZI_MST', 'SKRINING_GIZI_NRS2002', 'SKRINING_GIZI_STRONGKIDS']) {
    const sec = tpl(t).skema.sections.find((s) => s.score);
    const ranges = [...sec.score.ranges].sort((a, b) => a.min - b.min);
    for (let i = 1; i < ranges.length; i++) assert.equal(ranges[i].min, ranges[i - 1].max + 1, `${t} rentang bersambung`);
  }
});

test('ringkasSkrining membaca _skor_<section> dari data asesmen', () => {
  const r = ringkasSkrining('SKRINING_GIZI_NRS2002', { _skor_nrs2002: { total: 4, kategori: 'x' } });
  assert.equal(r.total, 4);
  assert.equal(r.berisiko, true);
  assert.equal(r.instrumen, 'NRS-2002');
  assert.equal(ringkasSkrining('SKRINING_GIZI_MST', JSON.stringify({ _skor_mst: { total: 0 } })).berisiko, false);
  assert.equal(ringkasSkrining('LAIN', {}), null);
  assert.equal(ringkasSkrining('SKRINING_GIZI_MST', {}), null);
});

test('instrumen disarankan menurut umur & jenis rawat', () => {
  assert.equal(instrumenDisarankan(5, 'RI'), 'SKRINING_GIZI_STRONGKIDS');
  assert.equal(instrumenDisarankan(40, 'RI'), 'SKRINING_GIZI_NRS2002');
  assert.equal(instrumenDisarankan(40, 'RJ'), 'SKRINING_GIZI_MST');
});

test('Sisa makanan Comstock 6 poin', () => {
  assert.ok(validSisa(95));
  assert.ok(!validSisa(90));
  assert.equal(rataSisa([0, 50, null, '']), 25);
  assert.equal(rataSisa([]), null);
  assert.equal(sisaDariKomponen({ pokok: 100, hewani: 95, nabati: 50 }), 75);
  assert.equal(sisaDariKomponen({ pokok: 0, sayur: 0 }), 0);
  assert.equal(sisaDariKomponen({}), null);
});
