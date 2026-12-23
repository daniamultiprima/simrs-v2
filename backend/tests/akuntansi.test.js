/**
 * Unit test modul akuntansi: aritmetika uang, jadwal penyusutan, umur piutang,
 * penyusun baris jurnal & parser mutasi bank.
 *   node --test tests/akuntansi.test.js
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toSen, fromSen, sumSen } from '../src/modules/akuntansi/money.js';
import { jadwalPenyusutan } from '../src/modules/akuntansi/aset.js';
import { bucketOf } from '../src/modules/akuntansi/piutang.js';
import { dr, cr, compactLines, sameLines } from '../src/modules/akuntansi/jurnal.service.js';
import { parseAngka, parseTanggal } from '../src/modules/akuntansi/kasbank.js';

test('aritmetika sen bebas galat float', () => {
  assert.equal(sumSen([0.1, 0.2]), 30);
  assert.equal(fromSen(sumSen([0.1, 0.2])), 0.3);
  assert.equal(toSen('12500.505'), 1250051);
});

test('penyusutan garis lurus: total = harga − residu, bulan terakhir menyerap pembulatan', () => {
  const j = jadwalPenyusutan({ harga_perolehan: 12_000_000, nilai_residu: 1_000_000, umur_bulan: 36, metode: 'GARIS_LURUS', tanggal_perolehan: '2026-11-15', kelompok: 'ALAT_MEDIS' });
  assert.equal(j.length, 36);
  assert.equal(j[0].tahun, 2026);
  assert.equal(j[0].bulan, 11);
  assert.equal(j[2].tahun, 2027);
  assert.equal(j[2].bulan, 1);
  const total = j.reduce((a, r) => a + r.nilai, 0);
  assert.equal(total, toSen(11_000_000));
  assert.equal(j.at(-1).nilai_buku, toSen(1_000_000));
  // 1.100.000.000 sen / 36 = 30.555.555,6 → 30.555.556 sen; 35 bulan pertama sama
  assert.ok(j.slice(0, 35).every((r) => r.nilai === 30_555_556));
  assert.equal(j.at(-1).nilai, toSen(11_000_000) - 35 * 30_555_556);
});

test('penyusutan saldo menurun ganda: menurun & berakhir tepat di residu', () => {
  const j = jadwalPenyusutan({ harga_perolehan: 50_000_000, nilai_residu: 5_000_000, umur_bulan: 48, metode: 'SALDO_MENURUN', tanggal_perolehan: '2026-01-01', kelompok: 'KENDARAAN' });
  assert.equal(j.length, 48);
  assert.equal(j[0].nilai, Math.round((toSen(50_000_000) * 2) / 48));
  for (let i = 1; i < 47; i++) assert.ok(j[i].nilai <= j[i - 1].nilai, `bulan ${i + 1} tidak menurun`);
  assert.equal(j.at(-1).nilai_buku, toSen(5_000_000));
  assert.ok(j.every((r) => r.nilai_buku >= toSen(5_000_000)));
});

test('tanah tidak disusutkan', () => {
  assert.deepEqual(jadwalPenyusutan({ harga_perolehan: 1e9, umur_bulan: 0, tanggal_perolehan: '2026-01-01', kelompok: 'TANAH' }), []);
});

test('bucket umur piutang', () => {
  assert.equal(bucketOf(0), '0_30');
  assert.equal(bucketOf(30), '0_30');
  assert.equal(bucketOf(31), '31_60');
  assert.equal(bucketOf(90), '61_90');
  assert.equal(bucketOf(180), '91_180');
  assert.equal(bucketOf(181), 'gt_180');
});

test('dr/cr dengan nilai negatif pindah sisi & compactLines menggabung', () => {
  assert.deepEqual(dr(1, -500), { akunId: 1, debit: 0, kredit: 50000 });
  const lines = compactLines([dr(1, 100), dr(1, 50), cr(2, 150), dr(3, 0)]);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].debit, 15000);
  assert.ok(sameLines(lines, [cr(2, 150), dr(1, 150)]));
});

test('parser angka & tanggal mutasi bank', () => {
  assert.equal(parseAngka('1.234.567,50'), 1234567.5);
  assert.equal(parseAngka('1,234,567.50'), 1234567.5);
  assert.equal(parseAngka('1.500.000'), 1500000);
  assert.equal(parseAngka('250000'), 250000);
  assert.equal(parseTanggal('03/11/2026'), '2026-11-03');
  assert.equal(parseTanggal('2026-11-03'), '2026-11-03');
});
