/**
 * Unit test perhitungan logistik & alat (fungsi murni, tanpa database).
 *   npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hitungSaran, klasifikasiABC } from '../src/modules/logistik/perencanaan.service.js';
import { hitungTotal, hargaNet } from '../src/modules/logistik/logistik.common.js';
import { statusKalibrasi, statusPemeliharaan, saranBerlaku } from '../src/modules/alat/alat.service.js';

test('hitungSaran: pemakaian 300/90 hari, lead 10, safety 5, review 30', () => {
  const s = hitungSaran({ keluar: 300, hariPeriode: 90, leadTime: 10, safetyHari: 5, reviewHari: 30, stok: 40, dalamPesanan: 0 });
  // harian = 3.333; safety = 16.67 → 17; ROP = 33.33 + 16.67 = 50; maks = 3.333×40 + 16.67 = 150
  assert.equal(s.reorder_point, 50);
  assert.equal(s.stok_maksimum, 150);
  assert.equal(s.saran_pesan, 110); // ceil(150 − 40)
  assert.equal(s.hari_tersisa, 12);
});

test('hitungSaran: stok + dalam pesanan di atas ROP → tidak perlu pesan', () => {
  const s = hitungSaran({ keluar: 300, hariPeriode: 90, leadTime: 10, safetyHari: 5, reviewHari: 30, stok: 40, dalamPesanan: 20 });
  assert.equal(s.saran_pesan, 0);
});

test('hitungSaran: tanpa pemakaian → saran 0', () => {
  assert.equal(hitungSaran({ keluar: 0, hariPeriode: 90, leadTime: 7, safetyHari: 7, reviewHari: 30, stok: 0, dalamPesanan: 0 }).saran_pesan, 0);
});

test('klasifikasiABC: kumulatif 80/95', () => {
  const m = klasifikasiABC([{ id: 1, nilai: 700 }, { id: 2, nilai: 150 }, { id: 3, nilai: 100 }, { id: 4, nilai: 50 }, { id: 5, nilai: 0 }]);
  assert.equal(m.get(1), 'A');
  assert.equal(m.get(2), 'A'); // kumulatif sebelum = 70% < 80%
  assert.equal(m.get(3), 'B'); // sebelum = 85%
  assert.equal(m.get(4), 'C'); // sebelum = 95%
  assert.equal(m.get(5), 'C');
});

test('hitungTotal: diskon & PPN dibulatkan ke rupiah', () => {
  const t = hitungTotal([{ qty: 3, hargaNet: hargaNet(1000, 10) }, { qty: 1, hargaNet: 333.33 }], 11);
  assert.equal(t.subtotal, 3033.33);
  assert.equal(t.ppn, 334);
  assert.equal(t.total, 3367.33);
});

test('statusKalibrasi', () => {
  const wajib = { wajib_kalibrasi: 1 };
  assert.equal(statusKalibrasi({ wajib_kalibrasi: 0 }, null, '2026-11-04').status, 'TIDAK_WAJIB');
  assert.equal(statusKalibrasi(wajib, null, '2026-11-04').status, 'BELUM');
  assert.equal(statusKalibrasi(wajib, { berlaku_sampai: '2026-11-03', hasil: 'LAIK' }, '2026-11-04').status, 'KEDALUWARSA');
  assert.equal(statusKalibrasi(wajib, { berlaku_sampai: '2026-12-04', hasil: 'LAIK' }, '2026-11-04').status, 'SEGERA');
  assert.equal(statusKalibrasi(wajib, { berlaku_sampai: '2026-12-05', hasil: 'LAIK' }, '2026-11-04').status, 'BERLAKU');
  assert.equal(statusKalibrasi(wajib, { berlaku_sampai: '2027-11-04', hasil: 'TIDAK_LAIK' }, '2026-11-04').status, 'TIDAK_LAIK');
});

test('statusPemeliharaan & saranBerlaku', () => {
  const a = { interval_pemeliharaan_hari: 90, tanggal_perolehan: '2026-01-01' };
  assert.deepEqual(statusPemeliharaan(a, '2026-10-01', '2026-11-04'), { status: 'TERJADWAL', jadwal: '2026-12-30', sisa_hari: 56 });
  assert.equal(statusPemeliharaan(a, null, '2026-11-04').status, 'TERLAMBAT');
  assert.equal(statusPemeliharaan({ interval_pemeliharaan_hari: null }, null, '2026-11-04').status, 'TIDAK_TERJADWAL');
  assert.equal(saranBerlaku('2026-11-04', 12), '2027-11-03');
});
