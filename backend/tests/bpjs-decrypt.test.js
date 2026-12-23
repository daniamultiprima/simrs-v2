/**
 * Uji dekripsi respons BPJS (round-trip): enkripsi dengan algoritma yang sama
 * seperti server BPJS → dekripsi dengan fungsi produksi → harus identik.
 *
 *   node --test tests/
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { decryptResponse, encryptForTest, makeSignature, deriveKey } from '../src/modules/bpjs/bpjs.crypto.js';

const CONS = '12345';
const SECRET = 'rahasiaUji';
const TS = '1762156800';

test('dekripsi round-trip menghasilkan objek yang sama', () => {
  const data = { peserta: { noKartu: '0001234567890', nama: 'BUDI SANTOSO', statusPeserta: { kode: '0', keterangan: 'AKTIF' } } };
  const cipher = encryptForTest(data, CONS, SECRET, TS);
  assert.deepEqual(decryptResponse(cipher, CONS, SECRET, TS), data);
});

test('kunci salah (timestamp berbeda) gagal didekripsi', () => {
  const cipher = encryptForTest({ a: 1 }, CONS, SECRET, TS);
  assert.throws(() => decryptResponse(cipher, CONS, SECRET, '1762156801'));
});

test('derivasi kunci sama dengan implementasi PHP v1 (sha256 biner, iv 16 byte awal)', () => {
  const { key, iv } = deriveKey(CONS, SECRET, TS);
  const expected = crypto.createHash('sha256').update(CONS + SECRET + TS).digest();
  assert.equal(key.length, 32);
  assert.deepEqual(key, expected);
  assert.deepEqual(iv, expected.subarray(0, 16));
});

test('signature HMAC-SHA256 base64 dari "consId&timestamp"', () => {
  const sig = makeSignature(CONS, SECRET, TS);
  const expected = crypto.createHmac('sha256', SECRET).update(`${CONS}&${TS}`).digest('base64');
  assert.equal(sig, expected);
});
