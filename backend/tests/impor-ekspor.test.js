/**
 * Uji unit inti Impor/Ekspor: penulis & pembaca XLSX, CSV (encoding, pemisah),
 * perlindungan formula injection, & normalisasi sel impor.  Jalankan:  npm test
 * (tidak membutuhkan database).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { xlsxBuffer, readXlsx, readTable, decodeText, parseCsv, detectDelimiter, csvLine, safeText, looksLikeFormula, excelSerial, serialToDate, colLetter } from '../src/core/spreadsheet.js';
import { normalisasiSel } from '../src/modules/impor/impor.normalisasi.js';

test('XLSX: tulis streaming lalu baca kembali (teks, angka, tanggal, karakter khusus)', async () => {
  const columns = [{ header: 'Kode' }, { header: 'Nama' }, { header: 'Tanggal', format: 'date' }, { header: 'Harga', format: 'rupiah' }, { header: 'Waktu', format: 'datetime' }];
  const rows = [
    ['A1', 'Café <&> "kutip"', '2026-11-04', 1500, '2026-11-04 08:30:00'],
    ['=1+1', '+62812', null, '', undefined],
  ];
  const buf = await xlsxBuffer({ sheetName: 'Uji/Coba', columns, title: 'Judul', subtitle: 'Sub' }, rows);
  assert.equal(buf.readUInt32LE(0), 0x04034b50, 'berkas harus arsip ZIP');
  const back = readXlsx(buf);
  assert.deepEqual(back[0], ['Judul']);
  assert.deepEqual(back[3], ['Kode', 'Nama', 'Tanggal', 'Harga', 'Waktu']);
  assert.deepEqual(back[4], ['A1', 'Café <&> "kutip"', '2026-11-04', '1500', '2026-11-04 08:30:00']);
  // Teks diawali "=" disimpan sebagai STRING (tidak menjadi rumus).
  assert.equal(back[5][0], '=1+1');
});

test('XLSX: banyak baris tetap valid (data descriptor & central directory)', async () => {
  const rows = Array.from({ length: 5000 }, (_, i) => [`K${i}`, i]);
  const buf = await xlsxBuffer({ columns: [{ header: 'k' }, { header: 'n', format: 'number' }] }, rows);
  const back = readXlsx(buf);
  assert.equal(back.length, 5001);
  assert.deepEqual(back[5000], ['K4999', '4999']);
});

test('readTable menolak .xls lama & berkas palsu', () => {
  assert.throws(() => readTable(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]), 'lama.xls'), /tidak didukung/);
  assert.throws(() => readTable(Buffer.from('bukan zip'), 'palsu.xlsx'), /bukan Excel/);
});

test('CSV: deteksi encoding UTF-8 BOM, UTF-8, Windows-1252, UTF-16LE', () => {
  assert.deepEqual(decodeText(Buffer.from('﻿nama\nJosé', 'utf8')), { text: 'nama\nJosé', encoding: 'utf-8-bom' });
  assert.equal(decodeText(Buffer.from('José', 'utf8')).encoding, 'utf-8');
  const ansi = decodeText(Buffer.from([0x4a, 0x6f, 0x73, 0xe9])); // "José" Windows-1252
  assert.deepEqual(ansi, { text: 'José', encoding: 'windows-1252' });
  const u16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('a;b', 'utf16le')]);
  assert.deepEqual(decodeText(u16), { text: 'a;b', encoding: 'utf-16le' });
});

test('CSV: pemisah otomatis & kutip RFC 4180', () => {
  assert.equal(detectDelimiter('a;b;c\n1;2;3'), ';');
  assert.equal(detectDelimiter('a,b\n1,2'), ',');
  assert.equal(detectDelimiter('a\tb'), '\t');
  assert.deepEqual(parseCsv('kode;nama\r\n1;"Jl. A; No ""5"""\n2;"baris\nbaru"'), [['kode', 'nama'], ['1', 'Jl. A; No "5"'], ['2', 'baris\nbaru']]);
});

test('Formula injection: ekspor diberi apostrof, impor ditolak', () => {
  assert.equal(safeText('=HYPERLINK("x")'), `'=HYPERLINK("x")`);
  assert.equal(safeText('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(safeText('-1500'), '-1500');
  assert.equal(safeText('+62812'), '+62812');
  assert.equal(csvLine(['=cmd|calc', 'a,b', 3, null]), `'=cmd|calc,"a,b",3,\r\n`);
  assert.equal(looksLikeFormula('=1+1'), true);
  assert.equal(looksLikeFormula('@x'), true);
  assert.equal(looksLikeFormula('-cmd'), true);
  assert.equal(looksLikeFormula('+62 812-3456'), false);
  assert.equal(looksLikeFormula('-5'), false);
  assert.equal(looksLikeFormula('Budi'), false);
});

test('Nomor seri tanggal Excel & huruf kolom', () => {
  assert.equal(excelSerial('1900-03-01'), 61);
  assert.equal(serialToDate(46330), '2026-11-04');
  assert.equal(serialToDate(46330.5, true), '2026-11-04 12:00:00');
  assert.equal(colLetter(0), 'A');
  assert.equal(colLetter(25), 'Z');
  assert.equal(colLetter(26), 'AA');
});

test('normalisasiSel: angka format Indonesia, tanggal, ya/tidak, apostrof, rumus', () => {
  assert.deepEqual(normalisasiSel('1.250.000,50', 'angka', 'csv'), { v: '1250000.50' });
  assert.deepEqual(normalisasiSel('Rp 15.000', 'angka', 'csv'), { v: '15000' });
  assert.deepEqual(normalisasiSel('12.5', 'angka', 'xlsx'), { v: '12.5' });
  assert.ok(normalisasiSel('dua', 'angka', 'csv').galat);
  assert.deepEqual(normalisasiSel('05/01/2020', 'tanggal'), { v: '2020-01-05' });
  assert.deepEqual(normalisasiSel('2020-1-5', 'tanggal'), { v: '2020-01-05' });
  assert.deepEqual(normalisasiSel('46330', 'tanggal'), { v: '2026-11-04' });
  assert.ok(normalisasiSel('kemarin', 'tanggal').galat);
  assert.deepEqual(normalisasiSel('Ya', 'bool'), { v: 'true' });
  assert.deepEqual(normalisasiSel('tidak', 'bool'), { v: 'false' });
  assert.deepEqual(normalisasiSel("'3271010101900001", 'teks'), { v: '3271010101900001' });
  assert.deepEqual(normalisasiSel('   ', 'teks'), { v: undefined });
  assert.ok(normalisasiSel('=HYPERLINK("http://x")', 'teks').galat);
});
