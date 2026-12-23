/**
 * Unit test parser data wilayah (format db/wilayah.sql cahyadsn/wilayah) &
 * pengaman jumlah minimum, serta integritas snapshot bawaan.
 *   node --test tests/wilayah.test.js
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { parseWilayahSql, validasiJumlah, SNAPSHOT_FILE } from '../src/modules/wilayah/wilayah.service.js';

const CONTOH = `-- Provinsi ACEH
INSERT INTO wilayah (kode, nama)
VALUES
('11','Aceh'),
('11.01','Kabupaten Aceh Selatan'),
('11.01.01','Bakongan'),
('11.01.01.2001','Keude  Bakongan'),
('92.71.01.1001','Ma''u'),
('12.71.02.1003','Sungg\\'al'),
('xx','Rusak'),
('11.01.01.2002','');`;

test('kode bertitik → tanpa titik, level & induk benar', () => {
  const { rows, jumlah, ditolak } = parseWilayahSql(CONTOH);
  assert.deepEqual(rows[0], ['11', 'Aceh', 1, null]);
  assert.deepEqual(rows[1], ['1101', 'Kabupaten Aceh Selatan', 2, '11']);
  assert.deepEqual(rows[2], ['110101', 'Bakongan', 3, '1101']);
  assert.deepEqual(rows[3], ['1101012001', 'Keude Bakongan', 4, '110101']); // spasi ganda dirapikan
  assert.equal(jumlah[4], 3);
  assert.equal(ditolak, 2); // kode rusak & nama kosong ditolak
});

test("apostrof di nama ('' dan \\') di-unescape", () => {
  const { rows } = parseWilayahSql(CONTOH);
  assert.equal(rows.find((r) => r[0] === '9271011001')[1], "Ma'u");
  assert.equal(rows.find((r) => r[0] === '1271021003')[1], "Sungg'al");
});

test('file terpotong ditolak sebelum menulis apa pun', () => {
  assert.throws(() => validasiJumlah({ 1: 38, 2: 514, 3: 7285, 4: 100 }), /tidak lengkap/);
  assert.doesNotThrow(() => validasiJumlah({ 1: 38, 2: 514, 3: 7285, 4: 83762 }));
});

test('snapshot bawaan utuh & lengkap', () => {
  const teks = zlib.gunzipSync(fs.readFileSync(SNAPSHOT_FILE)).toString('utf8');
  const { jumlah, ditolak } = parseWilayahSql(teks);
  assert.equal(ditolak, 0);
  assert.doesNotThrow(() => validasiJumlah(jumlah));
  assert.equal(jumlah[1], 38);
});
