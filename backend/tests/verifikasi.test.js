/**
 * Uji unit verifikasi dokumen (tanpa database):
 *   node --test tests/verifikasi.test.js
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.APP_KEY ??= 'x'.repeat(40);
process.env.JWT_ACCESS_SECRET ??= 'a'.repeat(40);
process.env.JWT_REFRESH_SECRET ??= 'b'.repeat(40);
const { newToken, TOKEN_RE, maskNama, scrubText, sanitizeRingkasan } = await import('../src/modules/verifikasi/verifikasi.service.js');

test('token acak 24 karakter base64url, tidak berulang', () => {
  const set = new Set();
  for (let i = 0; i < 5000; i++) {
    const t = newToken();
    assert.match(t, TOKEN_RE);
    set.add(t);
  }
  assert.equal(set.size, 5000);
});

test('format token selain 24 base64url ditolak (anti injeksi / enumerasi)', () => {
  for (const bad of ['', '1', "' OR 1=1 --", 'a'.repeat(23), 'a'.repeat(25), 'abc$%^&*()abc$%^&*()abcd']) assert.equal(TOKEN_RE.test(bad), false);
});

test('nama pasien disamarkan', () => {
  assert.equal(maskNama('budi santoso'), 'B*** S***');
  assert.equal(maskNama(''), '-');
});

test('NIK, no. kartu, dan no. HP disensor dari teks bebas', () => {
  const s = scrubText('NIK 1207231008960004 kartu 0001234567890 hp 081234567890');
  assert.doesNotMatch(s, /1207231008960004|0001234567890|081234567890/);
});

test('ringkasan generik: kunci sensitif dibuang, nama disamarkan, maks 8 baris', () => {
  const r = sanitizeRingkasan({ Nomor: 'IC-01', 'Nama Pasien': 'SITI AMINAH', NIK: '1207231008960004', Alamat: 'Jl. X', Diagnosis: 'I10', a: 1, b: 2, c: 3, d: 4, e: 5, f: 6 });
  assert.equal(r.Nomor, 'IC-01');
  assert.equal(r['Nama Pasien'], 'S*** A***');
  assert.equal(r.NIK, undefined);
  assert.equal(r.Alamat, undefined);
  assert.equal(r.Diagnosis, undefined);
  assert.ok(Object.keys(r).length <= 8);
});
