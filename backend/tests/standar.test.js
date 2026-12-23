/**
 * Uji unit STANDAR DATA (core/standar) — setiap validator & normalisasi: kasus valid & tidak valid.
 * Aturan yang sama dipakai frontend (src/lib/standar, sumber) dan backend (salinan hasil sinkron);
 * uji terakhir memastikan salinan backend tidak usang terhadap sumber TypeScript.
 *
 *   node --test tests/standar.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import * as S from '../src/core/standar/index.js';
import { zs } from '../src/core/standar/skema.js';
import { perintahStandar } from '../database/seeds/standar.js';

const eq = assert.equal;
const deq = assert.deepEqual;

// ---------------------------------------------------------------------------
test('waktu: validTanggal / normalTanggal (ISO 8601, kalender nyata)', () => {
  eq(S.validTanggal('2024-02-29'), true);
  eq(S.validTanggal('2023-02-29'), false);
  eq(S.validTanggal('2026-13-01'), false);
  eq(S.validTanggal('2026-1-01'), false);
  eq(S.validTanggal(20260101), false);
  eq(S.normalTanggal('31/12/2025'), '2025-12-31');
  eq(S.normalTanggal('1-2-2025'), '2025-02-01');
  eq(S.normalTanggal('2025-2-1'), '2025-02-01');
  eq(S.normalTanggal('20250201'), '2025-02-01');
  eq(S.normalTanggal('31/02/2025'), null);
  eq(S.normalTanggal('kemarin'), null);
  eq(S.normalTanggal('2026-11-03T20:00:00Z'), '2026-11-04'); // 20:00 UTC = 03:00 WIB besok
  eq(S.normalTanggal(new Date('2026-11-03T18:30:00Z')), '2026-11-04');
});

test('waktu: normalWaktu / keIso8601 / format tampilan', () => {
  eq(S.normalWaktu('2026-11-04 08:15'), '2026-11-04 08:15:00');
  eq(S.normalWaktu('2026-11-04T08:15:30'), '2026-11-04 08:15:30');
  eq(S.normalWaktu('2026-11-04T01:15:00Z'), '2026-11-04 08:15:00');
  eq(S.normalWaktu('2026-11-04T09:15:00+08:00'), '2026-11-04 08:15:00');
  eq(S.normalWaktu('2026-11-04T09:15:00+0800'), '2026-11-04 08:15:00');
  eq(S.normalWaktu('2026-11-04 24:00'), null);
  eq(S.normalWaktu('2026-02-30 10:00'), null);
  eq(S.normalWaktu('besok'), null);
  eq(S.normalWaktu('2026-11-04T01:15:00Z', 'Asia/Makassar'), '2026-11-04 09:15:00');
  eq(S.keIso8601('2026-11-04 08:15:00'), '2026-11-04T08:15:00+07:00');
  eq(S.keIso8601('2026-11-04 08:15:00', 'Asia/Jayapura'), '2026-11-04T08:15:00+09:00');
  eq(S.keIso8601('salah'), null);
  eq(S.offsetZona('Asia/Jakarta'), '+07:00');
  eq(S.formatTanggal('2026-11-04'), '04/11/2026');
  eq(S.formatTanggal('2026-11-04 10:00:00'), '04/11/2026');
  eq(S.formatTanggal(null), '-');
  eq(S.formatWaktu('2026-11-04 08:05:09'), '04/11/2026 08:05');
  eq(S.formatWaktu('2026-11-04 08:05:09', '-', true), '04/11/2026 08:05:09');
  eq(S.validJam('23:59'), true);
  eq(S.validJam('07:30:15'), true);
  eq(S.validJam('24:00'), false);
  eq(S.validJam('7:30'), false);
  eq(S.hariIni('Asia/Jakarta', new Date('2026-11-03T17:00:00Z')), '2026-11-04');
});

test('waktu: cekTanggalLahir', () => {
  eq(S.cekTanggalLahir('1990-05-01'), null);
  eq(S.cekTanggalLahir('01/05/1990'), null);
  eq(S.cekTanggalLahir('2999-01-01'), 'Tanggal lahir tidak boleh di masa depan');
  eq(S.cekTanggalLahir('1800-01-01'), 'Tanggal lahir lebih dari 150 tahun lalu');
  eq(S.cekTanggalLahir('1990-02-30'), 'Tanggal lahir tidak valid');
});

// ---------------------------------------------------------------------------
test('telepon: normalisasi E.164', () => {
  eq(S.normalTelepon('0812-3456-7890'), '+6281234567890');
  eq(S.normalTelepon('0812 3456 789'), '+628123456789');
  eq(S.normalTelepon('+62 812 3456 7890'), '+6281234567890');
  eq(S.normalTelepon('6281234567890'), '+6281234567890');
  eq(S.normalTelepon('81234567890'), '+6281234567890');
  eq(S.normalTelepon('(021) 555-1234'), '+62215551234');
  eq(S.normalTelepon('061-0000101'), '+62610000101');
  eq(S.normalTelepon('0062 812 3456 7890'), '+6281234567890');
  eq(S.normalTelepon('+60 12-345 6789'), '+60123456789');
  eq(S.normalTelepon('0021 555 1234'), '+215551234', 'awalan 00 = internasional');
  eq(S.normalTelepon('0800-1-234567'), '+628001234567');
  eq(S.normalTelepon('021 5551234 ext 12'), '+62215551234');
  // tidak valid
  eq(S.normalTelepon('0812-1'), null);
  eq(S.normalTelepon('08123456789012345'), null);
  eq(S.normalTelepon('abc'), null);
  eq(S.normalTelepon('0812abc4567'), null);
  eq(S.normalTelepon(''), null);
  eq(S.normalTelepon('12345'), null);
  eq(S.normalTelepon('+0123456789'), null);
  eq(S.validTelepon('081234567890'), true);
  eq(S.validTelepon('0812'), false);
  eq(S.cekTelepon('').ok, false);
  eq(S.cekTelepon('0215551234').jenis, 'TETAP');
  eq(S.cekTelepon('081234567890').jenis, 'SELULER');
  eq(S.cekTelepon('+60123456789').jenis, 'LUAR_NEGERI');
});

test('telepon: tampilan & konversi integrasi', () => {
  eq(S.formatTelepon('+6281234567890'), '0812-3456-7890');
  eq(S.formatTelepon('+6281234567890', 'internasional'), '+62 812-3456-7890');
  eq(S.formatTelepon('+62215551234'), '021-5551234');
  eq(S.formatTelepon('+62614567890'), '061-4567890');
  eq(S.formatTelepon('+622748123456'), '0274-8123456');
  eq(S.formatTelepon('+60123456789'), '+60123456789');
  eq(S.formatTelepon('nomor lama'), 'nomor lama');
  eq(S.formatTelepon(null), '');
  eq(S.teleponLokal('+6281234567890'), '081234567890');
  eq(S.teleponLokal('0812-1'), '08121');
  eq(S.teleponWa('0812-3456-7890'), '6281234567890');
  eq(S.teleponWa('x'), null);
  eq(S.validSeluler('081234567890'), true);
  eq(S.validSeluler('0215551234'), false);
});

// ---------------------------------------------------------------------------
test('NIK: struktur Dukcapil', () => {
  const lk = S.parseNik('3201010101800001');
  eq(lk.valid, true);
  eq(lk.jenis_kelamin, 'L');
  eq(lk.tanggal_lahir, '1980-01-01');
  eq(lk.kabkota, '3201');
  eq(lk.kecamatan, '320101');
  const pr = S.parseNik('1207234508960004'); // DD 45 → perempuan, 5 Agustus 1996
  eq(pr.valid, true);
  eq(pr.jenis_kelamin, 'P');
  eq(pr.tanggal_lahir, '1996-08-05');
  eq(S.parseNik('3201010101100001', 2026).tanggal_lahir, '2010-01-01');
  eq(S.parseNik('3201012902000001').valid, true, '29/02/2000');
  eq(S.validNik('3201-0101-0180-0001'), true, 'pemisah dibuang');
  // tidak valid
  eq(S.cekNik('320101010180000'), 'NIK harus 16 digit angka');
  eq(S.cekNik('9999999999999999'), 'NIK tidak diketahui? Kosongkan saja (jangan diisi 16 angka 9)');
  eq(S.cekNik('1111111111111111'), 'NIK tidak valid (angka berulang)');
  eq(S.cekNik('0001010101800001'), 'Kode provinsi NIK (00) tidak dikenal');
  eq(S.cekNik('2001010101800001'), 'Kode provinsi NIK (20) tidak dikenal');
  eq(S.cekNik('3200010101800001'), 'Kode kabupaten/kota pada NIK tidak valid (00)');
  eq(S.cekNik('3201000101800001'), 'Kode kecamatan pada NIK tidak valid (00)');
  eq(S.cekNik('3201013201800001'), 'Tanggal lahir pada NIK (digit 7–8) tidak valid');
  eq(S.cekNik('3201017201800001'), 'Tanggal lahir pada NIK (digit 7–8) tidak valid');
  eq(S.cekNik('3201013002800001'), 'Tanggal lahir pada NIK (digit 7–8) tidak valid');
  eq(S.cekNik('3201010113800001'), 'Bulan lahir pada NIK (digit 9–10) tidak valid');
  eq(S.cekNik('3201010101800000'), 'Nomor urut NIK (4 digit terakhir) tidak boleh 0000');
  eq(S.cekNik('1234567890123456'), 'Bulan lahir pada NIK (digit 9–10) tidak valid');
});

test('NIK: konsistensi dengan tanggal lahir & jenis kelamin = PERINGATAN', () => {
  deq(S.cekNikKonsisten('3201010101800001', { tanggal_lahir: '1980-01-01', jenis_kelamin: 'L' }), []);
  deq(S.cekNikKonsisten('3201014101800001', { tanggal_lahir: '1980-01-01', jenis_kelamin: 'P' }), []);
  const w = S.cekNikKonsisten('3201010101800001', { tanggal_lahir: '1980-01-02', jenis_kelamin: 'P' });
  eq(w.length, 2);
  assert.match(w[0], /Jenis kelamin tidak sesuai NIK/);
  assert.match(w[1], /Tanggal lahir tidak sesuai NIK \(NIK: 01\/01\/80\)/);
  deq(S.cekNikKonsisten('salah', { tanggal_lahir: '1980-01-01' }), []);
  deq(S.cekNikKonsisten('3201010101800001', {}), []);
});

test('No. KK, NPWP, NITKU, BPJS, paspor, PPK, kode RS', () => {
  eq(S.validNoKk('3201011203150007'), true);
  eq(S.cekNoKk('320101120315'), 'No. KK harus 16 digit angka');
  eq(S.cekNoKk('9901011203150007'), 'Kode provinsi No. KK (99) tidak dikenal');
  eq(S.cekNoKk('3201011203150000'), 'Nomor urut No. KK tidak boleh 0000');
  // NPWP
  eq(S.normalNpwp('01.234.567.8-901.000'), '0012345678901000');
  eq(S.normalNpwp('0012345678901000'), '0012345678901000');
  eq(S.normalNpwp('3201010101800001'), '3201010101800001', 'NIK sebagai NPWP');
  eq(S.normalNpwp('3201013201800001'), null, 'NIK tidak valid');
  eq(S.normalNpwp('12345'), null);
  eq(S.normalNpwp('000000000000000'), null);
  eq(S.validNpwp('01.234.567.8-901.000'), true);
  assert.match(S.cekNpwp('3201013201800001'), /NIK tidak valid/);
  eq(S.cekNpwp('123'), 'NPWP harus 16 digit (atau 15 digit format lama)');
  eq(S.formatNpwp('01.234.567.8-901.000'), '0012 3456 7890 1000');
  eq(S.validNitku('0012345678901000000001'), true);
  eq(S.validNitku('001234567890100000001'), false);
  // BPJS
  eq(S.validNoBpjs('0001234567890'), true);
  eq(S.cekNoBpjs('000123456789'), 'No. kartu BPJS harus 13 digit angka');
  eq(S.cekNoBpjs('0000000000000'), 'No. kartu BPJS tidak valid');
  // paspor
  eq(S.normalNoIdentitasLain(' a1234 567 '), 'A1234567');
  eq(S.validNoIdentitasLain('A1234567'), true);
  eq(S.validNoIdentitasLain('A1'), false);
  eq(S.validNoIdentitasLain('A12#45'), false);
  // PPK & RS
  eq(S.validKodePpk('0301R001'), true);
  eq(S.validKodePpk('0301r001'), true);
  eq(S.validKodePpk('0301R01'), false);
  eq(S.validKodeRs('1271011'), true);
  eq(S.validKodeRs('1000000309'), true);
  eq(S.validKodeRs('12710400001'), true);
  eq(S.validKodeRs('RS-001'), false);
});

test('NIP ASN, nomor dokumen (STR/SIP)', () => {
  const n = S.parseNip('198001012005011001');
  eq(n.valid, true);
  eq(n.tanggal_lahir, '1980-01-01');
  eq(n.tmt, '2005-01');
  eq(n.jenis_kelamin, 'L');
  eq(S.formatNip('198001012005011001'), '19800101 200501 1 001');
  eq(S.parseNip('19800101200501100').pesan, 'NIP ASN harus 18 digit');
  eq(S.parseNip('198013012005011001').valid, false);
  eq(S.parseNip('198001011990011001').valid, false, 'TMT sebelum usia 14');
  eq(S.parseNip('198001012005013001').valid, false, 'kode JK 3');
  eq(S.parseNip('198001012005011000').valid, false, 'urut 000');
  eq(S.validNoDokumen('STR-DEMO-DR01-2016'), true);
  eq(S.validNoDokumen('503/0123/SIP-DU/DPMPTSP/2024'), true);
  eq(S.validNoDokumen('KT.01.02/1/123456/2023'), true);
  eq(S.validNoDokumen('abc'), false);
  eq(S.validNoDokumen('TANPA-ANGKA'), false);
  eq(S.validNoDokumen('123#456'), false);
  eq(S.normalNoDokumen('  sip  /12/ 2024 '), 'SIP /12/ 2024');
});

// ---------------------------------------------------------------------------
test('alamat: RT/RW, kode pos, kode wilayah', () => {
  eq(S.normalRtRw('5'), '005');
  eq(S.normalRtRw('05'), '005');
  eq(S.normalRtRw('0005'), '005');
  eq(S.normalRtRw('RT 12'), '012');
  eq(S.normalRtRw('rw.3'), '003');
  eq(S.normalRtRw('0'), '000');
  eq(S.normalRtRw('1000'), null);
  eq(S.normalRtRw('1A'), null);
  eq(S.normalRtRw(''), null);
  eq(S.validRtRw('999'), true);
  eq(S.normalKodePos('20 111'), '20111');
  eq(S.normalKodePos('02011'), null);
  eq(S.normalKodePos('2011'), null);
  eq(S.validKodePos('99351'), true);
  eq(S.levelWilayah('12'), 1);
  eq(S.levelWilayah('12.71'), 2);
  eq(S.levelWilayah('12.71.04'), 3);
  eq(S.levelWilayah('12.71.04.1001'), 4);
  eq(S.levelWilayah('12.71.4'), 0);
  eq(S.levelWilayah('1271041001'), 4);
  eq(S.levelWilayah('12.7104'), 0);
  // Bentuk simpan = tanpa titik (sesuai tabel wilayah); tampilan bertitik.
  eq(S.normalKodeWilayah('12.71.04.1001'), '1271041001');
  eq(S.normalKodeWilayah('127104'), '127104');
  eq(S.normalKodeWilayah('12345'), null);
  eq(S.normalKodeWilayah('12.71.041001'), null);
  eq(S.formatKodeWilayah('1271041001'), '12.71.04.1001');
  eq(S.formatKodeWilayah('1271'), '12.71');
  eq(S.validKodeKelurahan('12.71.04.1001'), true);
  eq(S.validKodeKelurahan('1271041001'), true);
  eq(S.validKodeKelurahan('12.71.04'), false);
});

// ---------------------------------------------------------------------------
test('uang: parse & bulat rupiah (ISO 4217 IDR)', () => {
  eq(S.parseRupiah('Rp 1.250.000'), 1250000);
  eq(S.parseRupiah('Rp1.250.000,50'), 1250000.5);
  eq(S.parseRupiah('1250000'), 1250000);
  eq(S.parseRupiah('1250000.5'), 1250000.5);
  eq(S.parseRupiah('1.500'), 1500);
  eq(S.parseRupiah('12,5'), 12.5);
  eq(S.parseRupiah('-5.000'), -5000);
  eq(S.parseRupiah('(5.000)'), -5000);
  eq(S.parseRupiah(2500), 2500);
  eq(S.parseRupiah('1.2.3'), null);
  eq(S.parseRupiah('1,000.50'), null, 'format Inggris ditolak');
  eq(S.parseRupiah('abc'), null);
  eq(S.parseRupiah(''), null);
  eq(S.parseRupiah(Number.NaN), null);
  eq(S.bulatRupiah(1.005, 2), 1.01);
  eq(S.bulatRupiah(2.5), 3);
  eq(S.bulatRupiah(-2.5), -3);
  eq(S.bulatRupiah(0.1 + 0.2, 2), 0.3);
  eq(S.normalRupiah('Rp 1.250.000,50'), 1250001);
  eq(S.normalRupiah('Rp 1.250.000,50', { desimal: 2 }), 1250000.5);
  eq(S.normalRupiah('-1'), null);
  eq(S.normalRupiah('9.999.999.999.999'), null);
  eq(S.formatRupiah(1250000), 'Rp 1.250.000');
  eq(S.formatRupiah(1250.5), 'Rp 1.250,5');
  eq(S.formatRupiah(-5000), '-Rp 5.000');
  eq(S.formatAngkaRupiah(1250000), '1.250.000');
  eq(S.formatAngkaRupiah(''), '');
  eq(S.MATA_UANG.kode, 'IDR');
});

// ---------------------------------------------------------------------------
test('teks: spasi, nama, gelar, email', () => {
  eq(S.normalSpasi('  Budi \t  Santoso​ '), 'Budi Santoso');
  eq(S.normalTeksPanjang('a  \r\n\r\n\r\n\r\n b'), 'a\n\nb');
  eq(S.normalNama('  siti   aminah '), 'SITI AMINAH');
  eq(S.normalNama("ma`ruf", false), "ma'ruf");
  eq(S.normalNama('muh.ali'), 'MUH.ALI');
  eq(S.normalNama('dr . Budi , Sp.PD', false), 'dr. Budi, Sp.PD');
  eq(S.cekNama('Budi'), null);
  eq(S.cekNama('BY NY SITI (KEMBAR 2)'), null);
  eq(S.cekNama('MR X 2'), null);
  eq(S.cekNama('B'), 'Nama minimal 2 huruf');
  eq(S.cekNama(''), 'Nama wajib diisi');
  eq(S.cekNama('123'), 'Nama hanya boleh huruf, spasi, titik, koma, apostrof, dan tanda hubung');
  eq(S.cekNama('Budi <script>'), 'Nama hanya boleh huruf, spasi, titik, koma, apostrof, dan tanda hubung');
  eq(S.cekNama('a'.repeat(151)), 'Nama maksimal 150 karakter');
  deq(S.pisahGelar('Prof. dr. Budi Santoso, Sp.PD-KGEH, M.Kes'), { gelar_depan: 'Prof. dr.', nama: 'Budi Santoso', gelar_belakang: 'Sp.PD-KGEH, M.Kes' });
  deq(S.pisahGelar('Siti Rahmawati'), { gelar_depan: null, nama: 'Siti Rahmawati', gelar_belakang: null });
  deq(S.pisahGelar('Ns. Rina, S.Kep.'), { gelar_depan: 'Ns.', nama: 'Rina', gelar_belakang: 'S.Kep.' });
  eq(S.namaBergelar('Siti', 'dr.', 'Sp.PD'), 'dr. Siti, Sp.PD');
  eq(S.validEmail('nama@rs-contoh.co.id'), true);
  eq(S.validEmail('nama.depan+tag@domain.com'), true);
  eq(S.validEmail('nama@domain'), false);
  eq(S.validEmail('nama@@domain.com'), false);
  eq(S.validEmail('nama..x@domain.com'), false);
  eq(S.validEmail(`${'a'.repeat(65)}@domain.com`), false);
  eq(S.validEmail('nama@-domain.com'), false);
  eq(S.validEmail('nama@domain.c'), false);
  eq(S.normalEmail(' Nama@RS.Co.ID '), 'Nama@rs.co.id');
  eq(S.normalEmail('salah'), null);
});

// ---------------------------------------------------------------------------
test('negara ISO 3166-1 & bahasa BCP 47', () => {
  eq(S.NEGARA.length, 249);
  eq(new Set(S.NEGARA.map((n) => n.alpha2)).size, 249);
  eq(new Set(S.NEGARA.map((n) => n.alpha3)).size, 249);
  eq(new Set(S.NEGARA.map((n) => n.numerik)).size, 249);
  eq(S.cariNegara('ID').alpha3, 'IDN');
  eq(S.cariNegara('idn').alpha2, 'ID');
  eq(S.cariNegara('360').alpha2, 'ID');
  eq(S.cariNegara('Indonesia').alpha2, 'ID');
  eq(S.cariNegara('WNI').alpha2, 'ID');
  eq(S.cariNegara('malaysia').alpha2, 'MY');
  eq(S.cariNegara('Korea Selatan').alpha2, 'KR');
  eq(S.cariNegara('USA').alpha2, 'US');
  eq(S.cariNegara('Inggris').alpha2, 'GB');
  eq(S.cariNegara('Curacao').alpha2, 'CW', 'tanpa diakritik');
  eq(S.cariNegara('Negeri Antah'), null);
  eq(S.cariNegara(''), null);
  eq(S.namaNegara('TL'), 'Timor-Leste');
  eq(S.isWni('Indonesia'), true);
  eq(S.isWni('MY'), false);
  eq(S.isWni(''), true);
  // bahasa
  eq(new Set(S.BAHASA.map((b) => b.kode)).size, S.BAHASA.length, 'kode unik');
  eq(S.cariBahasa('id-ID').kode, 'id');
  eq(S.cariBahasa('Bahasa Jawa').kode, 'jv');
  eq(S.cariBahasa('batak').kode, 'bbc');
  eq(S.cariBahasa('Inggris').kode, 'en');
  eq(S.cariBahasa('Klingon'), null);
  eq(S.validTagBahasa('id'), true);
  eq(S.validTagBahasa('id-ID'), true);
  eq(S.validTagBahasa('zh-Hant-TW'), true);
  eq(S.validTagBahasa('ID'), false);
  eq(S.validTagBahasa('indonesia'), false);
  deq(S.normalBahasa('Indonesia, Batak'), { nama: 'Indonesia, Batak Toba', kode: 'id,bbc' });
  deq(S.normalBahasa('bahasa jawa dan bahasa indonesia'), { nama: 'Jawa, Indonesia', kode: 'jv,id' });
  deq(S.normalBahasa('Indonesia; Klingon'), { nama: 'Indonesia, Klingon', kode: 'id' });
  deq(S.normalBahasa(''), { nama: null, kode: null });
});

// ---------------------------------------------------------------------------
test('kode klinis: ICD-10, ICD-9-CM, LOINC, SNOMED CT, KFA, ATC', () => {
  eq(S.normalIcd10('e119'), 'E11.9');
  eq(S.normalIcd10('E11.9'), 'E11.9');
  eq(S.normalIcd10('i10'), 'I10');
  eq(S.normalIcd10('S72.00'), 'S72.00');
  eq(S.normalIcd10('G01*'), 'G01*');
  eq(S.normalIcd10('E11,9'), 'E11.9');
  eq(S.normalIcd10('11.9'), null);
  eq(S.normalIcd10('E1'), null);
  eq(S.validIcd10('E11.9'), true);
  eq(S.validIcd10('e119'), false, 'belum dinormalisasi');
  eq(S.normalIcd9cm('8744'), '87.44');
  eq(S.normalIcd9cm('87.4'), '87.4');
  eq(S.normalIcd9cm('99'), '99');
  eq(S.normalIcd9cm('874'), '87.4');
  // ICD-9-CM IM (iDRG, Manual E-Klaim 5.10.x) memuat kode 3 desimal, mis. 91.799.
  eq(S.normalIcd9cm('87.444'), '87.444');
  eq(S.normalIcd9cm('91799'), '91.799');
  eq(S.validIcd9cm('91.799'), true);
  eq(S.normalIcd9cm('87.4444'), null);
  eq(S.normalIcd9cm('A1'), null);
  eq(S.validIcd9cm('23.2'), true);
  eq(S.validIcd9cm('232'), false);
  for (const k of ['8480-6', '8462-4', '8867-4', '9279-1', '8310-5', '59408-5', '29463-7', '8302-2', '39156-5', '2345-7', '718-7', '882-1']) eq(S.validLoinc(k), true, k);
  eq(S.validLoinc('8480-5'), false);
  eq(S.validLoinc('8480'), false);
  eq(S.validLoinc('A480-6'), false);
  for (const k of ['38341003', '278149003', '112144000', '165747007', '26643006', '47625008', '73211009']) eq(S.validSnomed(k), true, k);
  eq(S.validSnomed('38341004'), false, 'digit cek');
  eq(S.validSnomed('12345'), false, 'terlalu pendek');
  eq(S.validSnomed('0038341003'), false, 'nol di depan');
  eq(S.jenisKfa('93001234'), 'PRODUK_AKTUAL');
  eq(S.jenisKfa('92001234'), 'PRODUK_VIRTUAL');
  eq(S.jenisKfa('91000101'), 'ZAT_AKTIF');
  eq(S.jenisKfa('83001234'), 'ALKES');
  eq(S.validKfa('94001234'), false);
  eq(S.validKfa('9300123'), false);
  eq(S.validAtc('A10BA02'), true);
  eq(S.validAtc('a10ba02'), true);
  eq(S.validAtc('A10'), true);
  eq(S.validAtc('A1'), false);
  eq(S.validAtc('A10BA2'), false);
});

test('satuan UCUM, golongan darah, rute', () => {
  eq(S.keUcum('mmHg'), 'mm[Hg]');
  eq(S.keUcum('x/menit'), '/min');
  eq(S.keUcum('°C'), 'Cel');
  eq(S.keUcum('10^3/µL'), '10*3/uL');
  eq(S.keUcum('ribu/uL'), '10*3/uL');
  eq(S.keUcum('mg/dl'), 'mg/dL');
  eq(S.keUcum('mg/dL'), 'mg/dL');
  eq(S.keUcum('mm/jam'), 'mm/h');
  eq(S.keUcum('tpm'), '[drp]/min');
  eq(S.keUcum('satuan aneh'), null);
  eq(S.keUcum(''), null);
  eq(S.labelSatuan('mm[Hg]'), 'mmHg');
  eq(S.labelSatuan('xyz'), 'xyz');
  deq(S.parseGolonganDarah('A+'), { golongan_darah: 'A', rhesus: '+' });
  deq(S.parseGolonganDarah('ab pos'), { golongan_darah: 'AB', rhesus: '+' });
  deq(S.parseGolonganDarah('O RH-'), { golongan_darah: 'O', rhesus: '-' });
  deq(S.parseGolonganDarah('0 negatif'), { golongan_darah: 'O', rhesus: '-' });
  deq(S.parseGolonganDarah('b'), { golongan_darah: 'B', rhesus: '?' });
  deq(S.parseGolonganDarah(''), { golongan_darah: '-', rhesus: '?' });
  eq(S.parseGolonganDarah('C+'), null);
  for (const g of S.GOLONGAN_DARAH) if (g.snomed) eq(S.validSnomed(g.snomed), true, g.kode);
  for (const r of S.RHESUS) if (r.snomed) eq(S.validSnomed(r.snomed), true, r.kode);
  for (const r of S.RUTE_PEMBERIAN) if (r.snomed) eq(S.validSnomed(r.snomed), true, r.kode);
});

test('TTV: LOINC, UCUM, batas fisiologis (galat) & normal (peringatan)', () => {
  for (const [k, d] of Object.entries(S.TTV)) {
    eq(S.validLoinc(d.loinc), true, `${k} LOINC`);
    assert.ok(d.min < d.maks, k);
  }
  deq(S.cekTtv({ sistolik: 120, diastolik: 80, nadi: 80, suhu: 36.7, spo2: 98 }), { galat: {}, peringatan: {} });
  const a = S.cekTtv({ sistolik: 1200, diastolik: '', nadi: 'abc', suhu: '36,5', respirasi: 18.5 });
  eq(a.galat.sistolik, 'Sistolik di luar batas wajar (40–300 mmHg)');
  eq(a.galat.nadi, 'Nadi harus angka');
  eq(a.galat.respirasi, 'Respirasi harus bilangan bulat');
  eq(a.galat.suhu, undefined, 'koma desimal diterima');
  const b = S.cekTtv({ sistolik: 90, diastolik: 95 });
  eq(b.galat.diastolik, 'Diastolik harus lebih kecil dari sistolik');
  const c = S.cekTtv({ sistolik: 160, spo2: 90, suhu: 38.5 });
  assert.match(c.peringatan.sistolik, /di luar rentang normal dewasa/);
  assert.ok(c.peringatan.spo2 && c.peringatan.suhu);
  deq(S.cekTtv({ nadi: 140 }, { dewasa: false }).peringatan, {}, 'anak: tanpa rentang dewasa');
  eq(S.bulatTtv('suhu', 36.66), 36.7);
  eq(S.bulatTtv('berat_badan', 3.256), 3.26);
  eq(S.bulatTtv('nadi', 80.4), 80);
});

// ---------------------------------------------------------------------------
test('kode sistem: KMK 1423 ↔ FHIR', () => {
  eq(S.jkKeKmk('L'), '1');
  eq(S.jkKeKmk('P'), '2');
  eq(S.jkKeKmk(null), '0');
  eq(S.jkKeFhir('L'), 'male');
  eq(S.jkKeFhir('P'), 'female');
  eq(S.jkKeFhir('X'), 'unknown');
  eq(S.jkDari('female'), 'P');
  eq(S.jkDari('1'), 'L');
  eq(S.jkDari('Laki-laki'), 'L');
  eq(S.jkDari('?'), null);
  eq(S.kmkReferensi('AGAMA', 'ISLAM'), '1');
  eq(S.kmkReferensi('AGAMA', 'KEPERCAYAAN_LAIN'), '7');
  eq(S.kmkReferensi('PENDIDIKAN', 'SMA_SMK'), '3');
  eq(S.kmkReferensi('STATUS_KAWIN', 'CERAI_MATI'), '4');
  eq(S.kmkReferensi('HUBUNGAN', 'IBU'), '2');
  eq(S.kmkReferensi('AGAMA', 'TIDAK_ADA'), null);
  deq(S.statusKawinFhir('KAWIN'), { system: 'http://terminology.hl7.org/CodeSystem/v3-MaritalStatus', code: 'M', display: 'Married' });
  eq(S.statusKawinFhir('X'), null);
  // Setiap kode KMK pada value set yang diatur ada pemetaannya.
  const kmk = (kat) => new Set(Object.values(S.META_REFERENSI[kat]).map((m) => m.kmk));
  deq([...kmk('AGAMA')].sort(), ['1', '2', '3', '4', '5', '6', '7', '8']);
  deq([...kmk('STATUS_KAWIN')].sort(), ['1', '2', '3', '4']);
  deq([...kmk('PENDIDIKAN')].sort(), ['0', '1', '2', '3', '4', '5', '6', '7', '8']);
  deq([...kmk('HUBUNGAN')].sort(), ['1', '2', '3', '4', '5', '6']);
});

// ---------------------------------------------------------------------------
test('skema Zod (zs): normalisasi, galat, opsional & PATCH', () => {
  const s = z.object({
    hp: zs.telepon(), wa: zs.seluler(), nik: zs.nik(), kk: zs.noKk(), npwp: zs.npwp(), bpjs: zs.noBpjs(), email: zs.email(),
    rt: zs.rtRw(), pos: zs.kodePos(), kel: zs.kodeWilayah(4), tgl: zs.tanggal(), lahir: zs.tanggalLahir(), waktu: zs.waktu(),
    tarif: zs.rupiah(), harga: zs.rupiah({ desimal: 2 }), nama: zs.namaOrang({ kapital: true }), catatan: zs.teksPanjang(20),
    str: zs.noDokumen(), nip: zs.nipAsn(), icd: zs.icd10(), icd9: zs.icd9cm(), loinc: zs.loinc(), snomed: zs.snomed(),
    kfa: zs.kfa(), atc: zs.atc(), negara: zs.negara(), ppk: zs.kodePpk(), rs: zs.kodeRs(), lain: zs.noIdentitasLain(),
  });
  const ok = s.parse({
    hp: '0812-3456-7890', wa: '+62 812 3456 7890', nik: '3201 0101 0180 0001', kk: '3201011203150007', npwp: '01.234.567.8-901.000',
    bpjs: '0001234567890', email: 'A@RS.CO.ID', rt: '5', pos: '20111', kel: '12.71.04.1001', tgl: '31/12/2025', lahir: '1990-01-01',
    waktu: '2026-11-04T01:00:00Z', tarif: 'Rp 1.250.000', harga: '312,505', nama: ' siti   aminah ', catatan: 'a\r\n\r\n\r\nb',
    str: 'str-1234', nip: '198001012005011001', icd: 'e119', icd9: '8744', loinc: '8480-6', snomed: '38341003', kfa: '93001234',
    atc: 'a10ba02', negara: 'Malaysia', ppk: '0301r001', rs: '1271011', lain: 'a 123 456',
  });
  deq(ok, {
    hp: '+6281234567890', wa: '+6281234567890', nik: '3201010101800001', kk: '3201011203150007', npwp: '0012345678901000',
    bpjs: '0001234567890', email: 'A@rs.co.id', rt: '005', pos: '20111', kel: '1271041001', tgl: '2025-12-31', lahir: '1990-01-01',
    waktu: '2026-11-04 08:00:00', tarif: 1250000, harga: 312.51, nama: 'SITI AMINAH', catatan: 'a\n\nb', str: 'STR-1234',
    nip: '198001012005011001', icd: 'E11.9', icd9: '87.44', loinc: '8480-6', snomed: '38341003', kfa: '93001234', atc: 'A10BA02',
    negara: 'MY', ppk: '0301R001', rs: '1271011', lain: 'A123456',
  });
  // String kosong → null; field tidak dikirim → tidak ada di hasil.
  deq(s.parse({ hp: '', nik: '  ' }), { hp: null, nik: null });
  deq(s.parse({}), {});
  // Galat spesifik per field.
  const r = s.safeParse({ hp: '0812', wa: '0215551234', nik: '3201013201800001', rt: '1A', tarif: '-5', lahir: '2999-01-01', email: 'x@y', icd: 'XX', negara: 'Atlantis', loinc: '8480-5', catatan: 'x'.repeat(21) });
  const g = Object.fromEntries(r.error.issues.map((i) => [i.path[0], i.message]));
  assert.match(g.hp, /Nomor HP/);
  eq(g.wa, 'Harus nomor HP (seluler), contoh 0812-3456-7890');
  eq(g.nik, 'Tanggal lahir pada NIK (digit 7–8) tidak valid');
  eq(g.rt, 'RT/RW 1–3 digit angka');
  eq(g.tarif, 'Tidak boleh negatif');
  eq(g.lahir, 'Tanggal lahir tidak boleh di masa depan');
  assert.match(g.email, /Email tidak valid/);
  assert.match(g.icd, /ICD-10/);
  assert.match(g.negara, /ISO 3166-1/);
  assert.match(g.loinc, /LOINC/);
  eq(g.catatan, 'Maksimal 20 karakter');
  // Wajib.
  const w = z.object({ nama: zs.namaOrang({ wajib: true }), lahir: zs.tanggalLahir({ wajib: true }) }).safeParse({ nama: '', lahir: null });
  deq(w.error.issues.map((i) => i.message), ['Nama wajib diisi', 'Tanggal lahir wajib diisi']);
  // NIK longgar (data lama) hanya cek 16 digit.
  eq(zs.nikLonggar().parse('1234567890123456'), '1234567890123456');
  eq(zs.nikLonggar().safeParse('123').success, false);
});

test('seed standar: referensi NEGARA/BAHASA & meta KMK terbentuk', () => {
  const cmd = perintahStandar();
  const negara = cmd.filter(([, p]) => p[0] === 'NEGARA');
  eq(negara.length, 249);
  eq(negara[0][1][1], 'ID', 'Indonesia urutan pertama');
  assert.ok(cmd.some(([, p]) => p[0] === 'BAHASA' && p[1] === 'jv'));
  assert.ok(cmd.some(([sql, p]) => sql.startsWith('UPDATE referensi') && p[1] === 'STATUS_KAWIN' && JSON.parse(p[0]).fhir_code === 'M'));
  assert.ok(cmd.some(([sql, p]) => sql.includes('satuan_ucum') && p[0] === '10*3/uL' && p.includes('10^3/ul')));
});

test('salinan backend standar = hasil transpil sumber frontend (tidak usang)', async (t) => {
  let gen;
  try {
    gen = await import('../scripts/sinkron-standar.mjs');
    gen.muatTypescript();
  } catch {
    t.skip('frontend/node_modules/typescript tidak tersedia');
    return;
  }
  const fs = await import('node:fs');
  for (const { nama, js } of gen.bangkitkan()) {
    const isi = fs.readFileSync(new URL(`../src/core/standar/${nama}`, import.meta.url), 'utf8');
    eq(isi, js, `src/core/standar/${nama} usang — jalankan: node scripts/sinkron-standar.mjs`);
  }
});
