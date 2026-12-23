/**
 * Uji murni (tanpa database) aturan nomor identitas yang diperbaiki:
 *  - klasifikasi kata kunci pencarian pasien (NIK/BPJS/HP/RM berpemisah)
 *  - variasi No. RM tanpa nol di depan (panjang RM 6–10)
 *  - jenis nomor peserta JKN (No. kartu 13 / NIK 16) & resolveNoKartu tanpa jaringan
 *  - angka klinis (hasil lab) "1.025" / "10.500" / "0.015" & angka dari alat
 *  - parseRupiah: kelompok ribuan pertama tidak boleh "0"
 *  - ICD-9-CM IM 3 desimal, nomor seluler NSN ≤ 13 digit, pesan 16 digit di kolom No. kartu
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { klasifikasiCari, variasiHp } from '../src/modules/pasien/cari-identitas.js';
import { variasiNoRm } from '../src/modules/pasien/no-rm.js';
import { jenisNomorPeserta, resolveNoKartu } from '../src/modules/bpjs/peserta.js';
import * as S from '../src/core/standar/index.js';

const eq = assert.equal;

test('klasifikasi pencarian: nomor berpemisah dikenali', () => {
  eq(klasifikasiCari('1271-0114-0368-9001').jenis, 'NIK');
  eq(klasifikasiCari('1271 0114 0368 9001').angka, '1271011403689001');
  eq(klasifikasiCari('0001 2345 67890').jenis, 'BPJS');
  eq(klasifikasiCari('0812-3456-7890').jenis, 'HP');
  assert.deepEqual(klasifikasiCari('+62 812 3456 7890').hp, ['+6281234567890', '081234567890', '6281234567890']);
  eq(klasifikasiCari('48').jenis, 'RM');
  eq(klasifikasiCari('14-03-1968').jenis, null, 'tanggal lahir bukan No. RM');
  eq(klasifikasiCari('TIGOR').jenis, null);
  eq(variasiHp('0800-1-234567'), null, 'bebas pulsa bukan seluler');
  eq(variasiHp('021-5551234'), null, 'telepon tetap bukan seluler');
});

test('variasi No. RM: tanpa nol di depan, semua panjang 6–10', () => {
  assert.deepEqual(variasiNoRm('48'), ['48', '000048', '0000048', '00000048', '000000048', '0000000048']);
  assert.ok(variasiNoRm('00-00-00-48').includes('00000048'));
  assert.deepEqual(variasiNoRm('RM-LAMA/12'), ['RM-LAMA/12']);
  assert.deepEqual(variasiNoRm(''), []);
});

test('nomor peserta JKN: No. kartu 13 / NIK 16', async () => {
  assert.deepEqual(jenisNomorPeserta('0001 2345 67890'), { jenis: 'NO_KARTU', nomor: '0001234567890' });
  eq(jenisNomorPeserta('1271011403689001').jenis, 'NIK');
  eq(jenisNomorPeserta('12345').jenis, null);
  eq(await resolveNoKartu(''), null);
  eq(await resolveNoKartu('0009-9910-0023-4'), '0009991000234');
  await assert.rejects(resolveNoKartu('12345'), (e) => e.details?.no_kartu?.includes('13 digit'));
  await assert.rejects(resolveNoKartu('0000000000000'), (e) => e.details?.no_kartu === 'No. kartu BPJS tidak valid');
  // NIK berstruktur salah ditolak sebelum memanggil BPJS.
  await assert.rejects(resolveNoKartu('9999999999999999'), (e) => /NIK/.test(e.details?.no_kartu ?? ''));
});

test('angka klinis: tafsiran "d.ddd" mengikuti rentang parameter', () => {
  eq(S.parseAngkaKlinis('1.025', [1.005, 1.03]), 1.025, 'berat jenis urine');
  eq(S.parseAngkaKlinis('10.500', [4000, 11000]), 10500, 'leukosit /µL');
  eq(S.parseAngkaKlinis('10.500', [4, 11]), 10.5, 'leukosit 10³/µL');
  eq(S.parseAngkaKlinis('0.015', [0, 0.04]), 0.015, 'troponin');
  eq(S.parseAngkaKlinis('150.000'), 150000, 'tanpa acuan → ribuan (kebiasaan tulis)');
  eq(S.parseAngkaKlinis('<0,5'), 0.5);
  eq(S.parseAngkaKlinis('1.250,5'), 1250.5);
  eq(S.parseAngkaKlinis('abc'), null);
  eq(S.angkaMesinKeIndonesia('1.025'), '1,025');
  eq(S.angkaMesinKeIndonesia('<0.5'), '<0,5');
  eq(S.angkaMesinKeIndonesia('12'), '12');
  eq(S.angkaMesinKeIndonesia('POSITIF'), 'POSITIF');
});

test('parseRupiah: "0.014" desimal, "1.030" ribuan', () => {
  eq(S.parseRupiah('0.014'), 0.014);
  eq(S.parseRupiah('1.030'), 1030);
  eq(S.parseRupiah('1.500.000'), 1500000);
  eq(S.parseRupiah('0.500,5'), null);
});

test('ICD-9-CM IM 3 desimal, seluler NSN ≤ 13, pesan NIK di kolom No. kartu', () => {
  eq(S.normalIcd9cm('91799'), '91.799');
  eq(S.validIcd9cm('91.799'), true);
  eq(S.cekTelepon('0812-3456-78901').ok, true, '13 digit dengan 0 (NSN 12)');
  eq(S.cekTelepon('0812-3456-789012').ok, true, '14 digit dengan 0 (NSN 13, Permenkominfo 14/2018)');
  eq(S.cekTelepon('0812-3456-7890123').ok, false);
  assert.match(S.cekNoBpjs('1271011403689001'), /NIK/);
});

test('telekonsultasi: kelas Encounter SATUSEHAT AMB bawaan, VR hanya bila diatur', async () => {
  const { kelasEncounter } = await import('../src/modules/satusehat/bundle.builder.js');
  eq(kelasEncounter({ jenis: 'RJ', cara_masuk: 'TELEKONSULTASI' }).code, 'AMB');
  eq(kelasEncounter({ jenis: 'RJ', cara_masuk: 'TELEKONSULTASI', kelas_encounter_tele: 'AMB' }).code, 'AMB');
  eq(kelasEncounter({ jenis: 'RJ', cara_masuk: 'TELEKONSULTASI', kelas_encounter_tele: 'VR' }).code, 'VR');
  eq(kelasEncounter({ jenis: 'RJ', cara_masuk: 'DATANG_SENDIRI', kelas_encounter_tele: 'VR' }).code, 'AMB', 'hanya kunjungan telekonsultasi');
  eq(kelasEncounter({ jenis: 'IGD' }).code, 'EMER');
  eq(kelasEncounter({ jenis: 'RI' }).code, 'IMP');
});
