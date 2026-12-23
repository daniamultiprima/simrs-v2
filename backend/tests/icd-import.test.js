/**
 * Unit test impor master ICD (parser berkas, aturan/flag koding, pemetaan sinkron BPJS).
 * Fungsi murni + berkas bawaan — tanpa jaringan & tanpa database.
 *   node --test tests/icd-import.test.js
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import {
  normalisasiKode9, normalisasiKode10, hitungFlagIcd10, hitungValidCode, cekKoding, flagEfektif, umurTahun, dalamRentang, tandaDariKode,
} from '../src/modules/master/icd.rules.js';
import { parseTeksIcd, parseRowsIcd, parseDelimited, deteksiPemisah, petakanDiagnosaBpjs, dekodeTeks } from '../src/modules/master/icd.parser.js';
import { ambilDiagnosaBpjs, hasilParseBpjs, bukaBuffer, BERKAS_BAWAAN_ICD9 } from '../src/modules/master/icd.import.js';
import { pool } from '../src/db/pool.js';

after(() => pool.end()); // logIntegrasi (fetch tiruan) memakai DB; tutup agar proses test selesai

// ---- Normalisasi kode ---------------------------------------------------------
test('ICD-9-CM: kode CMS tanpa titik → titik setelah 2 digit', () => {
  assert.equal(normalisasiKode9('8952'), '89.52');
  assert.equal(normalisasiKode9('391'), '39.1');
  assert.equal(normalisasiKode9('0001'), '00.01');
  assert.equal(normalisasiKode9('89.52'), '89.52');
  assert.equal(normalisasiKode9('89'), '89');
  assert.equal(normalisasiKode9('A00'), null);
  assert.equal(normalisasiKode9('89521'), null);
});

test('ICD-10: titik disisipkan, tanda †/* dibuang, akhiran "-" dibuang', () => {
  assert.equal(normalisasiKode10('a000'), 'A00.0');
  assert.equal(normalisasiKode10('M5493'), 'M54.93');
  assert.equal(normalisasiKode10('A17.0†'), 'A17.0');
  assert.equal(normalisasiKode10('G01*'), 'G01');
  assert.equal(normalisasiKode10('A00.-'), 'A00');
  assert.equal(normalisasiKode10(' j18.9 '), 'J18.9');
  assert.equal(normalisasiKode10('A00-A09'), null);
  assert.equal(normalisasiKode10('8952'), null);
  assert.deepEqual(tandaDariKode('A17.0†'), { asterisk: false, dagger: true });
  assert.deepEqual(tandaDariKode('G01*'), { asterisk: true, dagger: false });
});

// ---- Parser -------------------------------------------------------------------
const CMS = `0001 Therapeutic ultrasound of vessels of head and neck
391  Intra-abdominal venous shunt
8952 Electrocardiogram
9904 Transfusion of packed cells
8744 Routine chest x-ray, so described
`;

test('format CMS (CMS32_DESC_LONG_SG) dikenali otomatis meski judul memuat koma', () => {
  const h = parseTeksIcd(CMS, { jenis: 'icd9cm' });
  assert.equal(h.format, 'cms');
  assert.equal(h.baris.length, 5);
  assert.deepEqual(h.baris.map((b) => b.kode), ['00.01', '39.1', '89.52', '99.04', '87.44']);
  assert.equal(h.baris[1].nama, 'Intra-abdominal venous shunt');
  assert.equal(h.baris[4].nama, 'Routine chest x-ray, so described');
  assert.equal(h.galat.length, 0);
});

test('berkas bawaan ICD-9-CM CMS v32 utuh: 3.882 kode, 89.52 = Electrocardiogram', () => {
  const teks = zlib.gunzipSync(fs.readFileSync(BERKAS_BAWAAN_ICD9)).toString('latin1');
  const h = parseTeksIcd(teks, { jenis: 'icd9cm', format: 'cms' });
  assert.equal(h.baris.length, 3882);
  assert.equal(h.galat.length, 0);
  assert.equal(h.baris.find((b) => b.kode === '89.52')?.nama, 'Electrocardiogram');
  assert.ok(fs.existsSync(BERKAS_BAWAAN_ICD9.replace(/icd9cm-cms-v32\.txt\.gz$/, 'ICD9CM-LISENSI.txt')));
});

test('ekspor E-Klaim/iDRG (idr_codes): flag dibaca, sistem dipilih, ICD-9 & ICD-O dilewati', () => {
  const csv = [
    'id;code;code2;description;system;validcode;accpdx;asterisk;im',
    '5298;A00;A00;Cholera;ICD_10_2010_IM;0;Y;0;0',
    '5299;A00.0;A000;"Cholera due to Vibrio cholerae 01, biovar cholerae";ICD_10_2010_IM;1;Y;0;0',
    '11542;M01.5;M015;Arthritis in other viral diseases classified elsewhere;ICD_10_2010_IM;1;N;1;0',
    '13602;M54.93;M5493;Dorsalgia, unspecified, cervicothoracic region;ICD_10_2010_IM;1;Y;0;1',
    '1;00;00;Procedures and interventions, not elsewhere classified;ICD_9CM_2010_IM;0;Y;0;0',
    '2;A00.0;A000;Cholera (WHO);ICD_10_2010;1;Y;0;0',
    '3;8140/3;81403;Adenocarcinoma;ICD_O_MORFOLOGY;1;Y;0;0',
  ].join('\n');
  const h = parseTeksIcd(csv, { jenis: 'icd10' });
  assert.equal(h.format, 'eklaim');
  assert.equal(h.pemisah, ';');
  assert.equal(h.sistem.dipakai, 'ICD_10_2010_IM');
  assert.deepEqual(h.baris.map((b) => b.kode), ['A00', 'A00.0', 'M01.5', 'M54.93']);
  const m01 = h.baris.find((b) => b.kode === 'M01.5');
  assert.equal(m01.accpdx, 'N');
  assert.equal(m01.asterisk, 1);
  assert.equal(h.baris[0].validcode, 0);
  assert.equal(h.baris[3].im, 1);
  assert.equal(h.baris[1].nama, 'Cholera due to Vibrio cholerae 01, biovar cholerae');
  assert.equal(h.dilewati, 3); // ICD-9, ICD_10_2010 (sistem lain), ICD-O
  // Sistem dipilih manual
  const w = parseTeksIcd(csv, { jenis: 'icd10', sistem: 'ICD_10_2010' });
  assert.deepEqual(w.baris.map((b) => b.kode), ['A00.0']);
  // ICD-9-CM dari berkas yang sama
  const p = parseTeksIcd(csv, { jenis: 'icd9cm' });
  assert.deepEqual(p.baris.map((b) => b.kode), ['00']);
});

test('CSV WHO/Kemenkes "code;title" tanpa header & dengan header Indonesia', () => {
  const a = parseTeksIcd('A00.0;Kolera karena Vibrio cholerae 01\nA01.0;Demam tifoid\nB20-B24;Penyakit HIV\n', { jenis: 'icd10' });
  assert.equal(a.header, null);
  assert.deepEqual(a.baris.map((b) => [b.kode, b.nama]), [['A00.0', 'Kolera karena Vibrio cholerae 01'], ['A01.0', 'Demam tifoid']]);
  assert.equal(a.dilewati, 1); // baris blok "B20-B24"
  const b = parseTeksIcd('﻿Kode ICD,Nama Penyakit,Jenis Kelamin\r\nN40,Hiperplasia prostat,L\r\nO80,"Persalinan spontan, tunggal",P\r\nXYZ,Rusak,\r\n', { jenis: 'icd10' });
  assert.equal(b.pemisah, ',');
  assert.deepEqual(b.header, ['Kode ICD', 'Nama Penyakit', 'Jenis Kelamin']);
  assert.equal(b.baris[1].nama, 'Persalinan spontan, tunggal');
  assert.equal(b.baris[0].jenis_kelamin, 'L');
  assert.equal(b.galat.length, 1);
  assert.equal(b.galat[0].baris, 4);
});

test('TSV tanpa header berkolom banyak: kolom kode bertitik & judul terpanjang ditebak', () => {
  const tsv = ['3\tT\tX\t01\tA00\tA00.0\tA000\tCholera due to Vibrio cholerae 01, biovar cholerae\t001', '3\tT\tX\t01\tA00\tA00.1\tA001\tCholera due to Vibrio cholerae 01, biovar eltor\t001'].join('\n');
  const h = parseTeksIcd(tsv, { jenis: 'icd10' });
  assert.equal(h.pemisah, '\t');
  assert.deepEqual(h.baris.map((b) => b.kode), ['A00.0', 'A00.1']);
  assert.match(h.baris[0].nama, /biovar cholerae/);
});

test('pemetaan kolom manual, kode ganda, parseDelimited dengan kutip & baris baru', () => {
  const h = parseTeksIcd('x|kd|judul\n1|J18.9|Pneumonia\n2|J18.9|Ganda\n', { jenis: 'icd10', kolom: { kode: 'kd', nama: 2 } });
  assert.equal(h.baris.length, 1);
  assert.equal(h.duplikat, 1);
  assert.deepEqual(parseDelimited('a,"b ""c"", d"\n"e\nf",g', ','), [['a', 'b "c", d'], ['e\nf', 'g']]);
  assert.equal(deteksiPemisah('a;b;c\nd;e;f'), ';');
  assert.equal(dekodeTeks(Buffer.from([0x41, 0x30, 0x30, 0x3b, 0x53, 0xe9])), 'A00;Sé'); // latin1 jatuh-balik
});

test('baris JSON dari UI impor generik memakai alias kolom', () => {
  const h = parseRowsIcd([{ code: '8952', description: 'Electrocardiogram' }, { code: '9904', description: 'Transfusion' }], { jenis: 'icd9cm' });
  assert.equal(h.format, 'rows');
  assert.deepEqual(h.baris.map((b) => b.kode), ['89.52', '99.04']);
});

test('berkas gzip diunggah dibuka otomatis', () => {
  const gz = zlib.gzipSync(Buffer.from(CMS));
  assert.equal(String(bukaBuffer(gz)), CMS);
  assert.equal(bukaBuffer(Buffer.from('abc')).toString(), 'abc');
});

// ---- Flag & aturan --------------------------------------------------------------
test('flag dihitung dari kode: penyebab luar, asterisk, jenis kelamin, umur', () => {
  assert.equal(hitungFlagIcd10('V01.0').penyebab_luar, 1);
  assert.equal(hitungFlagIcd10('Y98').penyebab_luar, 1);
  assert.equal(hitungFlagIcd10('Z00.0').penyebab_luar, 0);
  assert.equal(hitungFlagIcd10('V01.0').accpdx, 'N');
  assert.equal(hitungFlagIcd10('G01').asterisk, 1);
  assert.equal(hitungFlagIcd10('G01').accpdx, 'N');
  assert.equal(hitungFlagIcd10('A17.0', { dagger: true }).dagger, 1);
  assert.equal(hitungFlagIcd10('N40').jenis_kelamin, 'L');
  assert.equal(hitungFlagIcd10('C61').jenis_kelamin, 'L');
  assert.equal(hitungFlagIcd10('O80').jenis_kelamin, 'P');
  assert.equal(hitungFlagIcd10('D07.5').jenis_kelamin, 'L');
  assert.equal(hitungFlagIcd10('D07.1').jenis_kelamin, 'P');
  assert.equal(hitungFlagIcd10('D07').jenis_kelamin, null);
  assert.equal(hitungFlagIcd10('I10').jenis_kelamin, null);
  assert.deepEqual([hitungFlagIcd10('O80').umur_min_tahun, hitungFlagIcd10('O80').umur_maks_tahun], [10, 55]);
  assert.equal(hitungFlagIcd10('P07.3').umur_maks_tahun, 0);
  assert.equal(hitungFlagIcd10('I10').accpdx, 'Y');
  assert.ok(dalamRentang('S31.2', 'S31.2-S31.3'));
  assert.ok(!dalamRentang('S31.4', 'S31.2-S31.3'));
});

test('validcode: kode yang punya turunan = kategori (0), leaf = 1', () => {
  const v = hitungValidCode(['A00', 'A00.0', 'A00.1', 'A01.0', 'M54', 'M54.9', 'M54.93', '89', '89.5', '89.52']);
  assert.equal(v.get('A00'), 0);
  assert.equal(v.get('A00.0'), 1);
  assert.equal(v.get('A01.0'), 1);
  assert.equal(v.get('M54'), 0);
  assert.equal(v.get('M54.9'), 0);
  assert.equal(v.get('M54.93'), 1);
  assert.equal(v.get('89'), 0);
  assert.equal(v.get('89.5'), 0);
  assert.equal(v.get('89.52'), 1);
});

test('flag tersimpan (E-Klaim) diutamakan di atas hasil hitung', () => {
  const f = flagEfektif({ kode: 'V75.6', accpdx: 'Y', validcode: 1, asterisk: null });
  assert.equal(f.accpdx, 'Y');
  assert.equal(f.penyebab_luar, 1);
  assert.equal(f.validcode, 1);
});

test('cekKoding: penyebab luar utama = error; lainnya peringatan', () => {
  const laki = { jenis_kelamin: 'L', tanggal_lahir: '1980-05-01' };
  const t = cekKoding({ diagnosa: [{ kode: 'W19', tipe: 'PRIMER' }], pasien: laki, tanggal: new Date('2026-11-04') });
  assert.equal(t[0].aturan, 'PENYEBAB_LUAR_UTAMA');
  assert.equal(t[0].severity, 'error');

  const t2 = cekKoding({ diagnosa: [{ kode: 'O80', tipe: 'PRIMER' }, { kode: 'G01', tipe: 'SEKUNDER' }], pasien: laki, tanggal: new Date('2026-11-04') });
  assert.ok(t2.some((x) => x.aturan === 'JENIS_KELAMIN' && x.kode === 'O80' && x.severity === 'peringatan'));
  assert.ok(!t2.some((x) => x.aturan === 'UMUR')); // 46 tahun masih 10–55

  const t3 = cekKoding({ diagnosa: [{ kode: 'G01', tipe: 'PRIMER' }], pasien: laki });
  assert.equal(t3[0].aturan, 'ASTERISK_UTAMA');

  const bayi = { jenis_kelamin: 'P', tanggal_lahir: '2026-10-01' };
  const t4 = cekKoding({ diagnosa: [{ kode: 'O80', tipe: 'PRIMER' }], pasien: bayi, tanggal: new Date('2026-11-04') });
  assert.ok(t4.some((x) => x.aturan === 'UMUR'));
  const dewasa = { jenis_kelamin: 'P', tanggal_lahir: '1990-01-01' };
  assert.ok(cekKoding({ diagnosa: [{ kode: 'P07.3', tipe: 'PRIMER' }], pasien: dewasa }).some((x) => x.aturan === 'UMUR'));

  const t5 = cekKoding({ diagnosa: [{ kode: 'R50.9', tipe: 'PRIMER' }, { kode: 'A01.0', tipe: 'SEKUNDER' }], pasien: dewasa });
  assert.ok(t5.some((x) => x.aturan === 'GEJALA_UTAMA'));
  const t6 = cekKoding({ diagnosa: [{ kode: 'S01.9', tipe: 'PRIMER' }], pasien: dewasa });
  assert.ok(t6.some((x) => x.aturan === 'PENYEBAB_LUAR_KURANG'));
  assert.equal(cekKoding({ diagnosa: [{ kode: 'S01.9', tipe: 'PRIMER' }, { kode: 'W19', tipe: 'PENYEBAB_LUAR' }], pasien: dewasa }).length, 0);

  const t7 = cekKoding({ diagnosa: [{ kode: 'A00', tipe: 'PRIMER', flag: { ...hitungFlagIcd10('A00'), validcode: 0 } }], pasien: dewasa });
  assert.ok(t7.some((x) => x.aturan === 'KODE_TIDAK_VALID'));
  assert.equal(cekKoding({ diagnosa: [{ kode: 'I10', tipe: 'PRIMER' }], pasien: dewasa }).length, 0);
  assert.equal(umurTahun('2000-11-05', new Date('2026-11-04T10:00:00')), 25);
});

// ---- Sinkron BPJS (VClaim tiruan) -------------------------------------------------
test('respons VClaim referensi diagnosa dipetakan, awalan "KODE - " dibuang', () => {
  const r = petakanDiagnosaBpjs({ diagnosa: [{ kode: 'A00.0', nama: 'A00.0 - Cholera due to Vibrio cholerae 01, biovar cholerae' }, { kode: 'A09', nama: 'A09 - Diarrhoea and gastroenteritis of presumed infectious origin' }, { kode: '', nama: 'x' }] });
  assert.deepEqual(r, [
    { kode: 'A00.0', nama: 'Cholera due to Vibrio cholerae 01, biovar cholerae' },
    { kode: 'A09', nama: 'Diarrhoea and gastroenteritis of presumed infectious origin' },
  ]);
});

test('sinkron BPJS: kata kunci tak ditemukan dilewati, INTEGRASI_NONAKTIF diteruskan', async () => {
  const dipanggil = [];
  const panggil = async (k) => {
    dipanggil.push(k);
    if (k === 'ZZZ') throw Object.assign(new Error('BPJS: Data tidak ditemukan'), { code: 'BPJS_ERROR' });
    return { diagnosa: [{ kode: `${k}.0`, nama: `${k}.0 - Nama ${k}` }, { kode: 'A09', nama: 'A09 - Diare' }] };
  };
  const { baris, perKata } = await ambilDiagnosaBpjs(['A00', 'ZZZ', 'A01'], { panggil });
  assert.deepEqual(dipanggil, ['A00', 'ZZZ', 'A01']);
  assert.deepEqual(baris.map((b) => b.kode), ['A00.0', 'A09', 'A01.0']);
  assert.equal(perKata[1].jumlah, 0);
  const h = hasilParseBpjs(baris);
  assert.equal(h.format, 'bpjs');
  assert.equal(h.baris.length, 3);

  const nonaktif = async () => {
    throw Object.assign(new Error('VClaim belum diaktifkan'), { code: 'INTEGRASI_NONAKTIF', status: 503 });
  };
  await assert.rejects(ambilDiagnosaBpjs(['A00'], { panggil: nonaktif }), (e) => e.code === 'INTEGRASI_NONAKTIF');
});

test('sinkron BPJS lewat fetch tiruan (callWithConfig tanpa enkripsi) → pemetaan sama', async (t) => {
  const { callWithConfig } = await import('../src/modules/bpjs/bpjs.client.js');
  const asli = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = asli;
  });
  let url = null;
  globalThis.fetch = async (u, init) => {
    url = u;
    assert.ok(init.headers['X-signature']);
    return new Response(JSON.stringify({ metaData: { code: '200', message: 'Sukses' }, response: { diagnosa: [{ kode: 'J18.9', nama: 'J18.9 - Pneumonia, unspecified' }] } }), { status: 200 });
  };
  const cfg = { kode: 'BPJS_VCLAIM', baseUrl: 'https://bpjs.tiruan/vclaim-rest', consId: '1', secret: 's', userKey: 'u' };
  const panggil = async (k) => (await callWithConfig(cfg, { method: 'GET', path: `/referensi/diagnosa/${encodeURIComponent(k)}`, encrypted: false })).response;
  const { baris } = await ambilDiagnosaBpjs(['J18'], { panggil });
  assert.equal(url, 'https://bpjs.tiruan/vclaim-rest/referensi/diagnosa/J18');
  assert.deepEqual(baris, [{ kode: 'J18.9', nama: 'Pneumonia, unspecified' }]);
});
