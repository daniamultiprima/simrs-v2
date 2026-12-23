/**
 * Uji MURNI penerapan standar data (NIK, telepon/WA, NPWP/NITKU, rekening, kode BPJS, konfigurasi
 * integrasi) di modul-modul — tanpa database (pool dibuat tetapi tidak pernah dipakai).
 *   node --test --test-concurrency=1 tests/standar-terapan.test.js
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';

process.env.NODE_ENV = 'test';

const { zx } = await import('../src/core/crud.js');
const { cekKonfigurasiIntegrasi } = await import('../src/core/integrasi.js');
const { waId, waIdMasuk } = await import('../src/modules/notifikasi/wa-cloud.js');
const { normalisasiHp, variasiTelepon } = await import('../src/modules/notifikasi/notifikasi.service.js');
const calc = await import('../src/modules/akuntansi/pajak.calc.js');
const PL = await import('../src/modules/bpjs/bpjs.payload.js');
const { pegawaiSchema } = await import('../src/modules/sdm/pegawai.js');
const { pemasokSchema } = await import('../src/modules/logistik/logistik.routes.js');
const { SKEMA_PENGATURAN_PDP } = await import('../src/modules/pelindungan-data/pdp.service.js');
const { KODE_POLI_BPJS_RE, KODE_DPJP_BPJS_RE } = await import('../src/modules/master/master.routes.js');
const { pool } = await import('../src/db/pool.js');

after(() => pool.end());

const NIK = '3201010101800001'; // 32 Jabar, lahir 01-01-1980, urut 0001

test('zx.nik: pemisah spasi/tanda hubung diterima & dinormalisasi; huruf/struktur salah ditolak', () => {
  const wajib = zx.nik();
  assert.equal(wajib.parse('3201 0101 0180 0001'), NIK);
  assert.equal(wajib.parse('3201-0101-0180-0001'), NIK);
  assert.equal(wajib.parse(' 3201.010101.800001 '), NIK);
  assert.equal(wajib.parse(NIK), NIK);
  assert.match(wajib.safeParse('3201abc101800001').error.issues[0].message, /16 digit angka/);
  assert.match(wajib.safeParse('3201010113800001').error.issues[0].message, /Bulan lahir/);
  assert.equal(wajib.safeParse(undefined).success, false, 'wajib bawaan (tte/module.js)');
  // Pola pemanggil opsional (sdm/pegawai.js, master nakes): '' → null, tidak dikirim → undefined.
  const opsional = z.preprocess((v) => (v === '' ? null : v), zx.nik().nullable().optional());
  assert.equal(opsional.parse(''), null);
  assert.equal(opsional.parse(undefined), undefined);
  assert.equal(opsional.parse('3201 0101 0180 0001'), NIK);
  assert.equal(pegawaiSchema.shape.nik.parse('3201-0101-0180-0001'), NIK);
});

test('WA: teleponWa menggantikan normalisasi lama (0062…, +62 0812…, nomor tidak valid → null)', () => {
  // Dua masukan yang dulu salah: "0062812…" → "62062812…"? dan "+62 0812…" → "620812…".
  assert.equal(waId('0062 812-3456-7890'), '6281234567890');
  assert.equal(waId('+62 0812-3456-7890'), '6281234567890');
  assert.equal(normalisasiHp('0062812345678 90'), '6281234567890');
  assert.equal(normalisasiHp('+62 0812-3456-7890'), '6281234567890');
  // Bentuk lama tetap
  for (const v of ['+6281234567890', '081234567890', '81234567890', '6281234567890', '0812-3456-7890']) assert.equal(normalisasiHp(v), '6281234567890', v);
  // Tidak valid → null (dulu dikembalikan apa adanya lalu dikirim)
  for (const v of ['', null, '12345', '0812', 'abc', '0812-3456-78901234']) assert.equal(normalisasiHp(v), null, String(v));
  // Luar negeri
  assert.equal(waId('+60 12-345 6789'), '60123456789');
  assert.equal(waId('60123456789'), '60123456789', 'wa_id berkode negara tanpa +');
  assert.equal(waIdMasuk('60123456789'), '60123456789');
  assert.equal(waIdMasuk('819012345678'), '819012345678', 'wa_id Jepang dari Meta tidak ditafsirkan sebagai HP Indonesia');
  assert.equal(waIdMasuk('6281234567890'), '6281234567890');
  assert.equal(waIdMasuk('081234567890'), '6281234567890', 'gateway lokal');
  assert.equal(waIdMasuk('abc'), null);
});

test('WA: variasi penulisan nomor untuk pencocokan data lama (opt-out & chatbot)', () => {
  const v = variasiTelepon('6281234567890');
  for (const x of ['6281234567890', '+6281234567890', '081234567890', '81234567890', '0812-3456-7890', '0812 3456 7890', '+62 812-3456-7890']) assert.ok(v.includes(x), x);
  assert.deepEqual(variasiTelepon('60123456789'), ['60123456789', '+60123456789']);
  assert.deepEqual(variasiTelepon(null), []);
});

test('NPWP/NITKU (pajak.calc): standar normalNpwp/validNitku, NITKU wajib diawali NPWP', () => {
  assert.equal(calc.normalisasiTin('01.234.567.8-901.000'), '0012345678901000');
  assert.equal(calc.normalisasiTin(NIK), NIK);
  assert.equal(calc.normalisasiTin('3171234567890001'), null, '16 digit non-0 harus NIK valid');
  assert.equal(calc.normalisasiTin('000000000000000'), null);
  assert.equal(calc.normalisasiNitku('', '012345678901000'), '0012345678901000000000');
  assert.equal(calc.normalisasiNitku('0012345678901000000001', '0012345678901000'), '0012345678901000000001');
  assert.equal(calc.normalisasiNitku('0012-3456-7890-1000-000001', '0012345678901000'), '0012345678901000000001');
  assert.equal(calc.normalisasiNitku('0099999999999999000001', '0012345678901000'), null, 'prefiks ≠ NPWP');
  assert.equal(calc.normalisasiNitku('3171234567890001000000', null), null, '16 digit pertama bukan NPWP valid');
  assert.equal(calc.normalisasiNitku('123', NIK), null);
});

test('Rekening bank: disimpan digit saja, 5–20 digit, pesan jelas', () => {
  for (const sk of [pegawaiSchema.shape.bank_rekening, pemasokSchema.shape.bank_rekening]) {
    assert.equal(sk.parse('123-456 789.0'), '1234567890');
    assert.equal(sk.parse(''), null);
    assert.equal(sk.parse('   '), null);
    assert.equal(sk.parse(undefined), undefined);
    assert.equal(sk.parse(1234567), '1234567');
    assert.match(sk.safeParse('1234').error.issues[0].message, /5–20 digit/);
    assert.match(sk.safeParse('1'.repeat(21)).error.issues[0].message, /5–20 digit/);
    assert.match(sk.safeParse('BCA 12345').error.issues[0].message, /hanya boleh angka/);
  }
});

test('No. BPJS Ketenagakerjaan (KPJ) pegawai: digit 8–13, longgar', () => {
  const sk = pegawaiSchema.shape.no_bpjs_tk;
  assert.equal(sk.parse('1234 5678 901'), '12345678901');
  assert.equal(sk.parse(''), null);
  assert.equal(sk.safeParse('1234567').success, false);
  assert.equal(sk.safeParse('KPJ12345678').success, false);
});

test('Antrean RS: kodedokter tidak lagi dikirim 0 diam-diam; nomorkartu JKN jatuh ke no_bpjs', () => {
  const k = { tanggal: '2026-11-04', kode_poli: 'INT', kode_dokter: '31574', nomor: 1, kode: 'A-001', penjamin_jenis: 'BPJS', no_kartu: '', no_bpjs: '0001234567890' };
  const b = PL.antreanAddBody(k, null, { jkn: 1, non: 0 }, 'KB');
  assert.equal(b.kodedokter, 31574);
  assert.equal(b.nomorkartu, '0001234567890', 'fallback pasien.no_bpjs');
  const non = PL.antreanAddBody({ ...k, penjamin_jenis: 'UMUM' }, null, { jkn: 0, non: 1 }, 'KB');
  assert.equal(non.nomorkartu, '', 'NON JKN: nomorkartu wajib kosong');
  assert.equal(non.nomorreferensi, '');
  for (const salah of ['', null, 'DR01', '0', '12a']) {
    assert.throws(() => PL.antreanAddBody({ ...k, kode_dokter: salah }, null, { jkn: 1, non: 0 }, 'KB'), (e) => e.status === 422 && e.code === 'KODE_DOKTER_BPJS_TIDAK_VALID', String(salah));
  }
  assert.throws(() => PL.jadwalDokterBody({ kodePoli: 'INT', kodeDokter: 'abc', jadwal: [] }), /Kode dokter DPJP BPJS/);
  assert.deepEqual(PL.icareBody('0001234567890', '31574'), { param: '0001234567890', kodedokter: 31574 });
});

test('E-Klaim: nomor_kartu_t untuk payor non-JKN tanpa kartu JKN (opsional, perilaku lama tetap)', () => {
  assert.deepEqual(PL.nomorKartuEklaim({ no_kartu: '', no_bpjs: '0001234567890', nik: NIK }), { nomor_kartu: '0001234567890', nomor_kartu_t: 'kartu_jkn' });
  assert.deepEqual(PL.nomorKartuEklaim({ nik: NIK }), { nomor_kartu: NIK, nomor_kartu_t: 'nik' });
  assert.deepEqual(PL.nomorKartuEklaim({ nik: null, jenis_identitas_lain: 'PASPOR', no_identitas_lain: 'a 123-4567' }), { nomor_kartu: 'A1234567', nomor_kartu_t: 'paspor' });
  assert.equal(PL.nomorKartuEklaim({}), null);
  const covid = { payor_id: '71', payor_cd: 'COVID-19' };
  assert.deepEqual(PL.eklaimClaimDataTambahan({}, covid, { nik: NIK }), { payor_id: '71', payor_cd: 'COVID-19', nomor_kartu: NIK, nomor_kartu_t: 'nik' });
  assert.deepEqual(PL.eklaimClaimDataTambahan({}, covid, { no_bpjs: '0001234567890', nik: NIK }), { payor_id: '71', payor_cd: 'COVID-19' }, 'punya kartu JKN → tidak diubah');
  assert.deepEqual(PL.eklaimClaimDataTambahan({}, { payor_id: '3', payor_cd: 'JKN' }, { nik: NIK }), { payor_id: '3', payor_cd: 'JKN' }, 'JKN tidak diubah');
  assert.deepEqual(PL.eklaimClaimDataTambahan({}, covid), { payor_id: '71', payor_cd: 'COVID-19' }, 'tanpa argumen pasien = perilaku lama');
});

test('Kode BPJS mapping: poli huruf besar 2–10, DPJP angka', () => {
  assert.ok(KODE_POLI_BPJS_RE.test('INT'));
  assert.ok(!KODE_POLI_BPJS_RE.test('int'));
  assert.ok(!KODE_POLI_BPJS_RE.test('IN-T'));
  assert.ok(!KODE_POLI_BPJS_RE.test('ABCDEFGHIJK'));
  assert.ok(KODE_DPJP_BPJS_RE.test('31574'));
  assert.ok(!KODE_DPJP_BPJS_RE.test('DR31574'));
});

test('Konfigurasi integrasi: kode PPK, kode RS, NIK coder divalidasi & dinormalisasi', () => {
  const ok = { kode_ppk: ' 0301r001 ', kode_rs: '3171000', coder_nik: '3201 0101 0180 0001', base_url: 'https://x' };
  assert.deepEqual(cekKonfigurasiIntegrasi(ok), {});
  assert.deepEqual(ok, { kode_ppk: '0301R001', kode_rs: '3171000', coder_nik: NIK, base_url: 'https://x' });
  const salah = cekKonfigurasiIntegrasi({ kode_ppk: 'PPK001', kode_rs: '123', coder_nik: '1234' });
  assert.deepEqual(Object.keys(salah).sort(), ['coder_nik', 'kode_ppk', 'kode_rs']);
  assert.deepEqual(cekKonfigurasiIntegrasi({ kode_ppk: '', kode_rs: null, url: 'x' }), {}, 'kosong dibiarkan');
});

test('Pengaturan PDP: telepon DPO → E.164, kosong tetap ""', () => {
  const sk = SKEMA_PENGATURAN_PDP.shape.dpo_telepon;
  assert.equal(sk.parse('021-5551234'), '+62215551234');
  assert.equal(sk.parse('0812 3456 7890'), '+6281234567890');
  assert.equal(sk.parse(''), '');
  assert.equal(sk.parse(undefined), '');
  assert.equal(sk.safeParse('hubungi email').success, false);
});
