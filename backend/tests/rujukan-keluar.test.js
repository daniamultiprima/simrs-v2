/**
 * Uji RUJUK KE RS LAIN (fungsi MURNI, TANPA jaringan & TANPA database):
 *   - draf klinis rujukan dari data resume RME (rujukan/keluar.js susunDrafKlinis)
 *   - data VClaim Rujukan/2.0/insert & Update dari rujukan lokal + aturan rujukan keluar FKRTL
 *   - payload lolos validator format VClaim server tiruan (scripts/mock-integrasi/validasi.js)
 *   node --test tests/rujukan-keluar.test.js
 */
process.env.NODE_ENV = 'test';
process.env.DB_HOST = '127.0.0.1';
process.env.DB_PORT = '9';
process.env.DB_NAME = 'tidak_dipakai';

import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { susunDrafKlinis, dataVclaim, teksTtv } = await import('../src/modules/rujukan/keluar.js');
const PL = await import('../src/modules/bpjs/bpjs.payload.js');
const V = await import('../scripts/mock-integrasi/validasi.js');
const { pool } = await import('../src/db/pool.js');
after(async () => pool.end().catch(() => {}));

const resume = () => ({
  kunjungan: { jenis: 'IGD', keluhan_utama: 'nyeri dada', unit_nama: 'IGD', alergi: 'Penisilin' },
  lama_rawat: null,
  triase: { level: 1, keluhan: 'nyeri dada', cara_datang: 'AMBULANS' },
  ttv_awal: { id: 1, sistolik: 90, diastolik: 60, nadi: 120, waktu: '2026-11-29 08:00:00' },
  ttv_akhir: { id: 2, sistolik: 100, diastolik: 70, nadi: 110, respirasi: 22, suhu: 36.8, spo2: 95, kesadaran: 'ALERT', gcs_e: 4, gcs_v: 5, gcs_m: 6, gcs_total: 15, waktu: '2026-11-29 09:15:00' },
  diagnosa: [
    { icd10_kode: 'I10', icd10_nama: 'Hypertension', tipe: 'SEKUNDER' },
    { icd10_kode: 'I21.0', icd10_nama: 'Acute transmural MI anterior', tipe: 'PRIMER' },
  ],
  prosedur: [],
  tindakan: [{ layanan_nama: 'EKG' }, { layanan_nama: 'EKG' }],
  penunjang: [
    { jenis: 'LAB', layanan_nama: 'Troponin', status: 'SELESAI', hasil_lab: [{ parameter: 'Troponin I', nilai: '2.1', satuan: 'ng/mL', flag: 'H' }] },
    { jenis: 'RADIOLOGI', layanan_nama: 'Thorax', status: 'PROSES', hasil_teks: 'rahasia draf', hasil_lab: [] },
  ],
  obat_selama_dirawat: [{ obat: 'Aspirin', kekuatan: '80 mg', signa: '4 tab', rute: 'PO' }],
  obat_pulang: [],
  resume: null,
  asesmen_awal: { data: { keluhan_utama: 'Nyeri dada kiri menjalar', rps: '2 jam', keadaan_umum: 'Sakit berat' } },
});

test('draf klinis: diagnosis primer, TTV terakhir, hasil penunjang tervalidasi saja, terapi', () => {
  const d = susunDrafKlinis(resume(), { subjective: 'nyeri', assessment: 'STEMI', plan: 'rujuk PCI' });
  assert.equal(d.diagnosa_kode, 'I21.0');
  assert.match(d.diagnosa_teks, /I10 Hypertension/);
  assert.match(d.ringkasan_klinis, /Keluhan utama: Nyeri dada kiri menjalar/);
  assert.match(d.ringkasan_klinis, /Alergi: Penisilin/);
  assert.match(d.ringkasan_klinis, /Triase IGD: P1/);
  assert.match(d.ringkasan_klinis, /A: STEMI/);
  assert.match(d.pemeriksaan_penunjang, /Troponin I 2\.1 ng\/mL \(H\)/);
  assert.match(d.pemeriksaan_penunjang, /Thorax: hasil belum tervalidasi/);
  assert.ok(!d.pemeriksaan_penunjang.includes('rahasia draf'));
  assert.match(d.terapi, /Aspirin 80 mg 4 tab \(PO\)/);
  assert.equal((d.terapi.match(/EKG/g) ?? []).length, 1);
  assert.match(d.kondisi_saat_dirujuk, /GCS E4V5M6 \(15\).*SpO₂ 95%.*pukul 09:15/);
  assert.deepEqual(d.ttv_dirujuk, { waktu: '2026-11-29 09:15:00', sistolik: 100, diastolik: 70, nadi: 110, respirasi: 22, suhu: 36.8, spo2: 95, gcs: 15, kesadaran: 'ALERT' });
  assert.equal(teksTtv(null), null);
});

test('draf klinis: kunjungan tanpa TTV/diagnosis tidak gagal', () => {
  const r = resume();
  Object.assign(r, { ttv_awal: null, ttv_akhir: null, diagnosa: [], penunjang: [], obat_selama_dirawat: [], tindakan: [], asesmen_awal: null, triase: null });
  const d = susunDrafKlinis(r, null);
  assert.equal(d.diagnosa_kode, null);
  assert.equal(d.ttv_dirujuk, null);
  assert.equal(d.pemeriksaan_penunjang, null);
});

const lokal = {
  arah: 'KELUAR', no_sep: '0301R0011125V000001', tipe_bpjs: 'PENUH', faskes_kode: '0101r002', faskes_tipe: 'FKRTL', diagnosa_kode: 'i21.0', poli_tujuan_kode: 'jan',
  tanggal_rujukan: '2026-11-29 10:00:00', kunjungan_jenis: 'RI', gawat_darurat: 1, diagnosa_teks: 'STEMI anterior', sarana_tujuan: null,
};

test('VClaim: insert rujukan penuh dari RI — jnsPelayanan 1, kode kapital, lolos spesifikasi', () => {
  const d = dataVclaim(lokal);
  assert.equal(d.jnsPelayanan, '1');
  assert.equal(d.tipeRujukan, '0');
  assert.equal(d.ppkDirujuk, '0101R002');
  assert.equal(d.poliRujukan, 'JAN');
  assert.equal(d.tglRencanaKunjungan, '2026-11-29');
  const body = PL.rujukanKeluarBody(d, { nama: 'dr. Rina' });
  assert.deepEqual(V.cocokBentuk(body, V.SPEK_VCLAIM['POST /Rujukan/2.0/insert']), []);
  assert.deepEqual(V.semuaString(body), []);
  assert.deepEqual(V.cekRujukanKeluar('POST /Rujukan/2.0/insert', body), []);
});

test('VClaim: rujuk balik ke FKTP — poliRujukan kosong, tipe 2; update memakai noRujukan', () => {
  const d = dataVclaim({ ...lokal, tipe_bpjs: 'RUJUK_BALIK', faskes_tipe: 'FKTP', faskes_kode: '0101R001', poli_tujuan_kode: null, kunjungan_jenis: 'RJ' });
  assert.equal(d.tipeRujukan, '2');
  assert.equal(d.poliRujukan, '');
  assert.equal(d.jnsPelayanan, '2');
  const { noSep: _x, ...u } = d;
  const body = PL.rujukanKeluarBody(u, { nama: 'x' }, '0301R0011125B000123');
  assert.deepEqual(V.cocokBentuk(body, V.SPEK_VCLAIM['PUT /Rujukan/2.0/Update']), []);
  assert.deepEqual(V.cekRujukanKeluar('PUT /Rujukan/2.0/Update', body), []);
});

test('VClaim: aturan rujukan keluar ditolak sebelum dikirim', () => {
  const salah = (r, kolom) => assert.throws(() => dataVclaim(r), (e) => Boolean(e.details?.[kolom]));
  salah({ ...lokal, no_sep: null }, 'kunjungan_id');
  salah({ ...lokal, faskes_kode: 'RSX' }, 'faskes_kode');
  salah({ ...lokal, poli_tujuan_kode: null }, 'poli_tujuan_kode');
  salah({ ...lokal, tipe_bpjs: 'RUJUK_BALIK', faskes_tipe: 'FKRTL' }, 'faskes_tipe');
  assert.throws(() => dataVclaim(lokal, { tgl_rencana_kunjungan: '2026-11-01' }));
  assert.throws(() => dataVclaim({ ...lokal, arah: 'MASUK' }));
});

test('validator tiruan: rujuk balik dengan poli & rencana sebelum tanggal rujukan ditandai', () => {
  const body = { request: { t_rujukan: { noSep: 'X', tglRujukan: '2026-11-29', tglRencanaKunjungan: '2026-11-28', ppkDirujuk: '0101R001', jnsPelayanan: '2', catatan: '', diagRujukan: 'I10', tipeRujukan: '2', poliRujukan: 'INT', user: 'u' } } };
  const m = V.cekRujukanKeluar('POST /Rujukan/2.0/insert', body);
  assert.equal(m.length, 2);
});
