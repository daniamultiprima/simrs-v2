/**
 * Uji unit: enkripsi E-Klaim, token WS RS, mesin status klaim, hari kerja, kode kelas Aplicares.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { eklaimEncrypt, eklaimDecrypt, keyFromHex } from '../src/modules/bpjs/eklaim.js';
import { buatToken, verifikasiToken } from '../src/modules/bpjs/wsrs.routes.js';
import { assertTransisi, hariKerja, TRANSISI } from '../src/modules/klaim/klaim.service.js';
import { saranKodeKelas } from '../src/modules/bpjs/aplicares.js';
import { pool } from '../src/db/pool.js';

after(() => pool.end());

const KEY = crypto.randomBytes(32).toString('hex');

test('E-Klaim: enkripsi → dekripsi menghasilkan objek sama', () => {
  const k = keyFromHex(KEY);
  const data = { metadata: { method: 'new_claim' }, data: { nomor_sep: '0001R0011126V000001', nama_pasien: 'UJI' } };
  const enc = eklaimEncrypt(data, k);
  const wrapped = `----BEGIN ENCRYPTED DATA----\n${enc.match(/.{1,76}/g).join('\n')}\n----END ENCRYPTED DATA----`;
  assert.deepEqual(eklaimDecrypt(wrapped, k), data);
});

test('E-Klaim: ciphertext dimodifikasi → signature ditolak', () => {
  const k = keyFromHex(KEY);
  const raw = Buffer.from(eklaimEncrypt({ a: 1 }, k), 'base64');
  raw[raw.length - 1] ^= 0xff;
  assert.throws(() => eklaimDecrypt(raw.toString('base64'), k), /Signature/);
});

test('E-Klaim: kunci bukan 32 byte hex → error jelas', () => {
  assert.throws(() => keyFromHex('abc'), /64 karakter hex/);
});

test('WS RS: token valid untuk username yang sama, ditolak untuk lainnya / kadaluarsa / dimodifikasi', () => {
  const t = buatToken('bpjs');
  assert.equal(verifikasiToken(t, 'bpjs'), true);
  assert.equal(verifikasiToken(t, 'lain'), false);
  assert.equal(verifikasiToken(buatToken('bpjs', -10), 'bpjs'), false);
  assert.equal(verifikasiToken(`${t}x`, 'bpjs'), false);
  assert.equal(verifikasiToken('', 'bpjs'), false);
});

test('Klaim: transisi status sah & tidak sah', () => {
  assert.doesNotThrow(() => assertTransisi('DRAFT', 'KODING'));
  assert.doesNotThrow(() => assertTransisi('TERKIRIM', 'PENDING'));
  assert.doesNotThrow(() => assertTransisi('LAYAK', 'DIBAYAR'));
  assert.throws(() => assertTransisi('DRAFT', 'FINAL'), /tidak bisa/);
  assert.throws(() => assertTransisi('DIBAYAR', 'KODING'), /tidak bisa/);
  assert.throws(() => assertTransisi('KODING', 'TERKIRIM'), /tidak bisa/);
  assert.deepEqual(TRANSISI.TIDAK_LAYAK, []);
});

test('Hari kerja: Senin→Senin berikutnya = 5', () => {
  assert.equal(hariKerja('2026-11-02', '2026-11-09'), 5);
  assert.equal(hariKerja('2026-11-06', '2026-11-09'), 1); // Jumat → Senin
  assert.equal(hariKerja('2026-11-04', '2026-11-04'), 0);
});

test('Aplicares: saran kode kelas dari kelas lokal', () => {
  assert.equal(saranKodeKelas({ kode: 'VVIP' }), 'VVP');
  assert.equal(saranKodeKelas({ kode: 'KELAS1', kode_bpjs: '1' }), 'KL1');
  assert.equal(saranKodeKelas({ kode: 'KRIS' }), 'KL3');
  assert.equal(saranKodeKelas({ kode: 'ICU' }), 'ICU');
});
