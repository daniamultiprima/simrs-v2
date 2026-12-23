/**
 * Unit test modul klinis lanjut (tanpa database):
 *   node --test tests/klinis-lanjut.test.js
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSigna } from '../src/modules/emar/signa.js';
import { normZat, kekuatanMg, zatDari } from '../src/modules/cdss/cdss.service.js';
import { cekEnamBenar, hitungJadwal } from '../src/modules/emar/module.js';
import { hitungKepatuhan } from '../src/modules/pathway/module.js';
import { pool } from '../src/db/pool.js';

test.after(() => pool.end());

test('parseSigna: pola umum', () => {
  assert.deepEqual(parseSigna('3x1').jam, ['06:00', '14:00', '22:00']);
  assert.equal(parseSigna('3x1').perHari, 3);
  assert.equal(parseSigna('3 x 1 tab sesudah makan').jumlahPerDosis, 1);
  assert.equal(parseSigna('2x1/2').jumlahPerDosis, 0.5);
  assert.equal(parseSigna('2x½').jumlahPerDosis, 0.5);
  assert.equal(parseSigna('2dd1').perHari, 2);
  assert.deepEqual(parseSigna('1x1 malam').jam, ['21:00']);
  assert.deepEqual(parseSigna('1x1 pagi').jam, ['07:00']);
  assert.deepEqual(parseSigna('tiap 8 jam').jam, ['06:00', '14:00', '22:00']);
  assert.equal(parseSigna('q12h').perHari, 2);
  assert.equal(parseSigna('1 kali sehari').perHari, 1);
});

test('parseSigna: PRN, stat, tidak dikenali', () => {
  const prn = parseSigna('k/p (bila perlu)');
  assert.equal(prn.prn, true);
  assert.deepEqual(prn.jam, []);
  assert.equal(parseSigna('3x1 k/p nyeri').prn, true);
  assert.equal(parseSigna('prn').dikenali, true);
  assert.equal(parseSigna('stat').stat, true);
  assert.equal(parseSigna('oles tipis').dikenali, false);
  assert.equal(parseSigna('').dikenali, false);
});

test('normalisasi zat & kekuatan', () => {
  assert.equal(normZat('Metformin HCl'), 'metformin');
  assert.equal(normZat('Amlodipine besylate'), 'amlodipin');
  assert.equal(normZat('Aspirin'), 'asam asetilsalisilat');
  assert.equal(normZat('Diclofenac Sodium'), 'natrium diklofenak');
  assert.deepEqual(zatDari({ nama_generik: 'Paracetamol + Kafein' }), ['paracetamol', 'kafein']);
  assert.equal(kekuatanMg('500 mg'), 500);
  assert.equal(kekuatanMg('1 g'), 1000);
  assert.equal(kekuatanMg('4 mg/2 mL'), 4);
  assert.equal(kekuatanMg('250 mcg'), 0.25);
  assert.equal(kekuatanMg('Tablet'), null);
});

test('hitungJadwal: jumlah dosis & jam', () => {
  const mulai = new Date(2026, 10, 4, 10, 0, 0); // 4 Nov 10:00
  const d = hitungJadwal({ jam: ['06:00', '14:00', '22:00'], mulai, jumlahDosis: 5 });
  assert.equal(d.length, 5);
  assert.equal(d[0].getHours(), 14); // 06:00 sudah lewat > 30 mnt → mulai 14:00
  assert.equal(d[1].getHours(), 22);
  assert.equal(d[2].getDate(), 5);
  assert.equal(d[2].getHours(), 6);
});

const jadwal = (over = {}) => ({ nama_obat: 'Paracetamol 500 mg', dosis: '1 Tablet', rute: 'Oral', waktu_jadwal: '2026-11-04 14:00:00', is_high_alert: 0, ...over });
const pasien = { no_rm: '00001234' };
const barang = { id: 7, kode: 'OB001' };
const now = new Date(2026, 10, 4, 14, 10, 0);

test('6 benar: pasien salah ditolak, benar lolos', () => {
  const salah = cekEnamBenar({ jadwal: jadwal(), pasien, barang, body: { scan_rm: '00009999' }, petugasId: 1, now });
  assert.ok(salah.err.scan_rm);
  const benar = cekEnamBenar({ jadwal: jadwal(), pasien, barang, body: { scan_rm: '1234' }, petugasId: 1, now }); // nol di depan diabaikan
  assert.deepEqual(benar.err, {});
  assert.equal(benar.flags.scan_pasien, 1);
});

test('6 benar: tanpa scan wajib identifikasi manual 2 identitas', () => {
  assert.ok(cekEnamBenar({ jadwal: jadwal(), pasien, barang, body: {}, petugasId: 1, now }).err.scan_rm);
  assert.ok(cekEnamBenar({ jadwal: jadwal(), pasien, barang, body: { identitas_manual: 'scanner rusak' }, petugasId: 1, now }).err.scan_rm);
  assert.deepEqual(cekEnamBenar({ jadwal: jadwal(), pasien, barang, body: { identitas_manual: 'scanner rusak', konfirmasi_identitas: true }, petugasId: 1, now }).err, {});
});

test('6 benar: jendela waktu, obat, dosis, high-alert', () => {
  const telat = new Date(2026, 10, 4, 15, 30, 0);
  assert.ok(cekEnamBenar({ jadwal: jadwal(), pasien, barang, body: { scan_rm: pasien.no_rm }, petugasId: 1, now: telat }).err.alasan_waktu);
  assert.deepEqual(cekEnamBenar({ jadwal: jadwal(), pasien, barang, body: { scan_rm: pasien.no_rm, alasan_waktu: 'pasien sedang HD' }, petugasId: 1, now: telat }).err, {});
  assert.ok(cekEnamBenar({ jadwal: jadwal(), pasien, barang, body: { scan_rm: pasien.no_rm, scan_obat: 'OB999' }, petugasId: 1, now }).err.scan_obat);
  assert.ok(cekEnamBenar({ jadwal: jadwal(), pasien, barang, body: { scan_rm: pasien.no_rm, dosis: '2 Tablet' }, petugasId: 1, now }).err.catatan);
  const ha = jadwal({ is_high_alert: 1 });
  assert.ok(cekEnamBenar({ jadwal: ha, pasien, barang, body: { scan_rm: pasien.no_rm }, petugasId: 1, now }).err.pemeriksa2_id);
  assert.ok(cekEnamBenar({ jadwal: ha, pasien, barang, body: { scan_rm: pasien.no_rm, pemeriksa2_id: 1 }, petugasId: 1, now }).err.pemeriksa2_id);
  assert.deepEqual(cekEnamBenar({ jadwal: ha, pasien, barang, body: { scan_rm: pasien.no_rm, pemeriksa2_id: 2 }, petugasId: 1, now }).err, {});
});

test('kepatuhan pathway: NA & non-wajib tidak dihitung', () => {
  const k = hitungKepatuhan([
    { wajib: true, status: 'YA' },
    { wajib: true, status: 'YA' },
    { wajib: true, status: 'TIDAK' },
    { wajib: true, status: 'NA' },
    { wajib: false, status: 'TIDAK' },
    { wajib: true, status: null },
  ]);
  assert.equal(k.persen, 66.7);
  assert.equal(k.belum, 1);
});
