/**
 * Uji unit kecakapan penanda tangan persetujuan (usia dewasa & pengecualian menikah).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDiriSendiri, kecakapanPasien, normalBatasUsia, pernahMenikah, validasiPenandaTangan } from '../src/modules/consent/kecakapan.js';

const pada = new Date(2026, 10, 4); // 4 Nov 2026

test('pernahMenikah mengikuti kode STATUS_KAWIN', () => {
  assert.equal(pernahMenikah('KAWIN'), true);
  assert.equal(pernahMenikah('CERAI_HIDUP'), true);
  assert.equal(pernahMenikah('Cerai Mati'), true);
  assert.equal(pernahMenikah('BELUM_KAWIN'), false);
  assert.equal(pernahMenikah(null), false);
  assert.equal(pernahMenikah(''), false);
});

test('batas usia default 18, hanya 18–21 yang diterima', () => {
  assert.equal(normalBatasUsia(undefined), 18);
  assert.equal(normalBatasUsia(21), 21);
  assert.equal(normalBatasUsia(16), 18);
  assert.equal(normalBatasUsia('abc'), 18);
});

test('pasien 17 tahun belum menikah → belum dewasa; tepat 18 tahun → dewasa', () => {
  assert.equal(kecakapanPasien({ tanggalLahir: '2009-11-05', pada }).belum_dewasa, true, 'besok ulang tahun ke-17');
  assert.equal(kecakapanPasien({ tanggalLahir: '2008-11-05', pada }).belum_dewasa, true, '17 tahun 364 hari');
  assert.equal(kecakapanPasien({ tanggalLahir: '2008-11-04', pada }).belum_dewasa, false, 'tepat 18 tahun');
});

test('batas 21 (KUHPerdata) & pengecualian sudah menikah', () => {
  const k20 = kecakapanPasien({ tanggalLahir: '2006-01-01', batasUsia: 21, pada });
  assert.equal(k20.umur_tahun, 20);
  assert.equal(k20.belum_dewasa, true);
  assert.equal(kecakapanPasien({ tanggalLahir: '2006-01-01', batasUsia: 21, statusKawin: 'KAWIN', pada }).belum_dewasa, false);
  assert.equal(kecakapanPasien({ tanggalLahir: '2010-01-01', statusKawin: 'KAWIN', pada }).belum_dewasa, false);
});

test('tanggal lahir tidak diketahui → tidak diblokir', () => {
  assert.equal(kecakapanPasien({ tanggalLahir: null, pada }).belum_dewasa, false);
});

test('validasi penanda tangan "Diri sendiri"', () => {
  const anak = kecakapanPasien({ tanggalLahir: '2015-06-01', pada });
  assert.ok(isDiriSendiri('Diri sendiri'));
  assert.ok(isDiriSendiri(' diri  SENDIRI '));
  assert.ok(!isDiriSendiri('Ibu'));
  assert.match(validasiPenandaTangan('Diri sendiri', anak), /orang tua\/wali/);
  assert.equal(validasiPenandaTangan('Ibu', anak), null);
  assert.equal(validasiPenandaTangan('Diri sendiri', kecakapanPasien({ tanggalLahir: '1990-01-01', pada })), null);
});
