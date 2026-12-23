/**
 * Uji fase KLINIS & TINDAK_LANJUT SATUSEHAT (data klinis berkode, migrasi 230):
 *   Condition keluhan utama (chief-complaint) & kondisi pulang · Observation triase CTAS,
 *   DOA & sarana transportasi · ClinicalImpression prognosis · CarePlan · Procedure edukasi
 *   · QuestionnaireResponse Q0007 · NutritionOrder · ServiceRequest rawat inap/SPRI/kontrol/rujukan,
 *   ditambah pengiriman bundle lewat klien HTTP dengan fetch tiruan.
 * TANPA jaringan & TANPA database.
 *   node --test tests/satusehat-klinis.test.js
 * Kode mengikuti Playbook RJ & IGD SATUSEHAT (lihat docs/SATUSEHAT.md §3).
 */
process.env.NODE_ENV = 'test';
process.env.DB_HOST = '127.0.0.1';
process.env.DB_PORT = '9'; // port "discard" — tidak ada MySQL di sini
process.env.DB_NAME = 'tidak_dipakai';

import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { buildKlinis, buildTindakLanjut, itemTelaahResep, transportasiTriase, PHASE_ORDER, PHASES } = await import('../src/modules/satusehat/bundle.builder.js');
const { FHIR_UTC_RE } = await import('../src/modules/satusehat/fhir.util.js');
const { kodeValid } = await import('../src/modules/satusehat/terminologi.routes.js');
const client = await import('../src/modules/satusehat/satusehat.client.js');
const { pool } = await import('../src/db/pool.js');

after(async () => {
  await pool.end().catch(() => {});
});

const ORG = '10000004';
const SCT = 'http://snomed.info/sct';
const LOINC = 'http://loinc.org';

function data(extra = {}) {
  return {
    kunjungan: { id: 11, no_registrasi: 'IGD-20261104-0001', jenis: 'IGD', status: 'SELESAI', waktu_daftar: '2026-11-04 08:00:00', waktu_mulai: '2026-11-04 08:10:00', waktu_selesai: '2026-11-04 10:00:00', cara_pulang: 'DIRAWAT', keadaan_pulang: 'MEMBAIK' },
    pasien: { id: 5, ihs: 'P02478375538', nama: 'BUDI' },
    dokter: { id: 2, ihs: 'N10000001', nama: 'dr. Andi' },
    diagnosa: [{ id: 20, kode: 'A09', nama: 'Diare', tipe: 'PRIMER' }],
    terkode: [
      { id: 1, jenis: 'KELUHAN_UTAMA', sistem: 'SNOMED', kode: '62315008', display: 'Diarrhea', teks: 'BAB cair 6x sejak kemarin', waktu: '2026-11-04 08:12:00', nakes: { ihs: 'N10000001', nama: 'dr. Andi' } },
      { id: 2, jenis: 'KELUHAN_PENYERTA', sistem: 'SNOMED', kode: '422400008', display: 'Vomiting', teks: null, waktu: '2026-11-04 08:12:00', nakes: { ihs: null, nama: 'Ns. Dewi' } },
      { id: 3, jenis: 'PROGNOSIS', sistem: 'SNOMED', kode: '170968001', display: 'Prognosis good', teks: 'Dehidrasi ringan, respons baik', waktu: '2026-11-04 09:50:00', nakes: { ihs: 'N10000001', nama: 'dr. Andi' } },
      { id: 4, jenis: 'EDUKASI', sistem: 'SNOMED', kode: '61310001', display: 'Nutrition education', teks: 'Oralit & makan sedikit-sering', waktu: '2026-11-04 09:55:00', nakes: { ihs: 'N10000003', nama: 'Ns. Rina' } },
    ],
    triase: [{ id: 31, waktu: '2026-11-04 08:05:00', level: 3, cara_datang: 'Jalan Kaki', data: { transportasi: 'MOTOR' }, petugas: { ihs: 'N10000002', nama: 'Ns. Dewi' } }],
    rencana: [
      { entitas: 'asesmen_rencana', id: 41, jenis: 'RENCANA', teks: 'Rehidrasi IV, observasi', waktu: '2026-11-04 08:20:00', penulis: { ihs: 'N10000001', nama: 'dr. Andi' } },
      { entitas: 'cppt_instruksi', id: 42, jenis: 'INSTRUKSI', teks: 'RL 20 tpm', waktu: '2026-11-04 08:25:00', penulis: { ihs: null, nama: 'dr. Jaga' } },
    ],
    telaah: [{
      resep_id: 81, no_resep: 'RSP-1', waktu_telaah: '2026-11-04 09:00:00', apoteker: { ihs: 'N10000020', nama: 'apt. Fajar' }, item_ids: [91, 92],
      telaah: { administratif: { identitas_pasien: true, identitas_dokter: true, tanggal_resep: true, ruang_asal: false }, farmasetik: { nama_kekuatan: true, jumlah: true, stabilitas: true, aturan_pakai: true }, klinis: { ketepatan: true, duplikasi: true, alergi: false, kontraindikasi: true, interaksi: true }, catatan: 'Ruang asal dikonfirmasi' },
    }],
    diet: [{ id: 61, jenis_diet: 'TKTP', jenis_nama: 'Diet Tinggi Kalori Tinggi Protein', bentuk_makanan: 'LUNAK', waktu_makan: ['PAGI', 'SIANG'], kalori: 2100, alergi: 'udang', pantangan: null, catatan: null, status: 'AKTIF', created_at: '2026-11-04 09:30:00', pemesan: { ihs: 'N10000004', nama: 'Nutrisionis' }, kode: [{ kode: '436721000124103', display: 'Increased energy diet' }, { kode: '1055200005', display: 'Increased protein and/or protein derivative diet' }] }],
    tindakLanjut: {
      rawatInap: { kunjungan_id: 12, waktu: '2026-11-04 10:00:00', unit_nama: 'Ruang Melati' },
      spri: [{ id: 71, nomor: '0301R0011126K000001', tanggal: '2026-11-04', created_at: '2026-11-04 09:58:00' }],
      kontrol: [],
      rujukan: [{ id: 51, no_rujukan: 'RJK-0001', faskes_nama: 'RSUP Dr. Sardjito', faskes_tipe: 'FKRTL', poli_tujuan: 'Bedah', diagnosa_kode: 'K35.8', diagnosa_teks: 'Apendisitis akut', kondisi_saat_dirujuk: 'Stabil', tanggal_rujukan: '2026-11-04 09:59:00' }],
    },
    ...extra,
  };
}
const ctx = (extra = {}) => ({
  orgId: ORG,
  encounterId: 'enc-1',
  sent: new Set(['diagnosa:20:Condition', 'resep_item:91:MedicationRequest']),
  sentIds: new Map([['diagnosa:20:Condition', 'cond-20'], ['resep_item:91:MedicationRequest', 'mr-91']]),
  ...extra,
});
const byType = (bundle, t) => bundle.entry.filter((e) => e.resource.resourceType === t).map((e) => e.resource);

test('Fase baru terdaftar: KLINIS sesudah OBAT, TINDAK_LANJUT sebelum ALERGI', () => {
  // KLINIS_LANJUT (Playbook RI v6.0 lanjutan, N2-09) sesudah KLINIS: MedicationAdministration merujuk MedicationRequest fase OBAT.
  assert.deepEqual(PHASE_ORDER, ['INTI', 'LAB', 'RADIOLOGI', 'OBAT', 'KLINIS', 'KLINIS_LANJUT', 'TINDAK_LANJUT', 'ALERGI', 'RESUME']);
  assert.equal(typeof PHASES.KLINIS, 'function');
  assert.equal(typeof PHASES.TINDAK_LANJUT, 'function');
});

test('Condition keluhan utama: kategori Kemkes chief-complaint, SNOMED + teks bebas; penyerta problem-list-item', () => {
  const { bundle, missing } = buildKlinis(data(), ctx());
  assert.deepEqual(missing, []);
  const cond = byType(bundle, 'Condition');
  const ku = cond.find((c) => c.code.coding[0].code === '62315008');
  assert.deepEqual(ku.category, [{ coding: [{ system: 'http://terminology.kemkes.go.id', code: 'chief-complaint', display: 'Chief Complaint' }] }]);
  assert.deepEqual(ku.code, { coding: [{ system: SCT, code: '62315008', display: 'Diarrhea' }], text: 'BAB cair 6x sejak kemarin' });
  assert.deepEqual(ku.encounter, { reference: 'Encounter/enc-1' });
  assert.deepEqual(ku.subject, { reference: 'Patient/P02478375538', display: 'BUDI' });
  assert.match(ku.recordedDate, FHIR_UTC_RE);
  assert.equal(ku.recorder.reference, 'Practitioner/N10000001');
  const penyerta = cond.find((c) => c.code.coding[0].code === '422400008');
  assert.equal(penyerta.category[0].coding[0].code, 'problem-list-item');
  assert.equal(penyerta.recorder.reference, 'Practitioner/N10000001', 'perekam tanpa IHS → DPJP');
});

test('Kondisi saat pulang: otomatis dari keadaan pulang MEMBAIK bila klinisi tidak memilih', () => {
  const { bundle, meta } = buildKlinis(data(), ctx());
  const kp = byType(bundle, 'Condition').find((c) => c.code.coding[0].code === '268910001');
  assert.ok(kp, 'Condition 268910001 dikirim');
  assert.equal(kp.code.coding[0].display, "Patient's condition improved");
  assert.ok(meta.some((m) => m.entitas === 'kunjungan_kondisi_pulang' && m.entitas_id === 11));
  // Bila klinisi memilih eksplisit → tidak ada Condition otomatis.
  const d = data();
  d.terkode.push({ id: 5, jenis: 'KONDISI_PULANG', sistem: 'SNOMED', kode: '359746009', display: "Patient's condition stable", waktu: '2026-11-04 10:00:00', nakes: {} });
  const r = buildKlinis(d, ctx());
  assert.equal(r.meta.filter((m) => m.entitas === 'kunjungan_kondisi_pulang').length, 0);
  assert.ok(byType(r.bundle, 'Condition').some((c) => c.code.coding[0].code === '359746009'));
});

test('Observation triase CTAS (LOINC 75910-0 → LA6114-8) & sarana transportasi (74286-6 → Motorcycle)', () => {
  const { bundle } = buildKlinis(data(), ctx());
  const obs = byType(bundle, 'Observation');
  const tri = obs.find((o) => o.code.coding[0].code === '75910-0');
  assert.deepEqual(tri.category, [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'survey', display: 'Survey' }] }]);
  assert.deepEqual(tri.valueCodeableConcept.coding, [{ system: LOINC, code: 'LA6114-8', display: '3' }]);
  assert.equal(tri.performer[0].reference, 'Practitioner/N10000002');
  const tr = obs.find((o) => o.code.coding[0].code === '74286-6');
  assert.deepEqual(tr.valueCodeableConcept.coding, [{ system: SCT, code: '90748009', display: 'Motorcycle' }]);
});

test('Triase DOA → SNOMED 63238001; "Ambulans" di cara datang → Ground ambulance', () => {
  const d = data({ triase: [{ id: 32, waktu: '2026-11-04 08:01:00', level: 1, cara_datang: 'Ambulans', data: { doa: true }, petugas: {} }] });
  const obs = byType(buildKlinis(d, ctx()).bundle, 'Observation');
  assert.deepEqual(obs.find((o) => o.code.coding[0].code === '75910-0').valueCodeableConcept.coding, [{ system: SCT, code: '63238001', display: 'Dead on arrival at hospital' }]);
  assert.equal(obs.find((o) => o.code.coding[0].code === '74286-6').valueCodeableConcept.coding[0].code, 'LA9315-8');
  assert.equal(transportasiTriase({ cara_datang: 'Kursi Roda', data: {} }), null);
});

test('ClinicalImpression prognosis: SNOMED 20481000, prognosisCodeableConcept, problem = Condition diagnosis terkirim', () => {
  const ci = byType(buildKlinis(data(), ctx()).bundle, 'ClinicalImpression')[0];
  assert.equal(ci.status, 'completed');
  assert.deepEqual(ci.code.coding, [{ system: SCT, code: '20481000', display: 'Determination of prognosis' }]);
  assert.deepEqual(ci.prognosisCodeableConcept, [{ coding: [{ system: SCT, code: '170968001', display: 'Prognosis good' }] }]);
  assert.deepEqual(ci.problem, [{ reference: 'Condition/cond-20', display: 'A09 Diare' }]);
  assert.equal(ci.identifier[0].system, `http://sys-ids.kemkes.go.id/clinicalimpression/${ORG}`);
  assert.equal(ci.summary, 'Dehidrasi ringan, respons baik');
});

test('CarePlan: IGD kategori Kemkes TK000068; RJ 736271009; RI 736353004', () => {
  const cps = byType(buildKlinis(data(), ctx()).bundle, 'CarePlan');
  assert.equal(cps.length, 2);
  assert.deepEqual(cps[0].category[0].coding[0], { system: 'http://terminology.kemkes.go.id', code: 'TK000068', display: 'Emergency care plan' });
  assert.equal(cps[0].title, 'Rencana Rawat Pasien');
  assert.equal(cps[0].intent, 'plan');
  assert.equal(cps[1].title, 'Instruksi Medik dan Keperawatan Pasien');
  assert.equal(cps[1].author.reference, 'Practitioner/N10000001', 'penulis tanpa IHS → DPJP');
  const rj = data();
  rj.kunjungan.jenis = 'RJ';
  assert.equal(byType(buildKlinis(rj, ctx()).bundle, 'CarePlan')[0].category[0].coding[0].code, '736271009');
  rj.kunjungan.jenis = 'RI';
  assert.equal(byType(buildKlinis(rj, ctx()).bundle, 'CarePlan')[0].category[0].coding[0].code, '736353004');
});

test('Procedure edukasi: kategori 409073007, kode KPTL 10913 + SNOMED topik', () => {
  const p = byType(buildKlinis(data(), ctx()).bundle, 'Procedure')[0];
  assert.deepEqual(p.category.coding, [{ system: SCT, code: '409073007', display: 'Education' }]);
  assert.deepEqual(p.code.coding, [
    { system: 'http://terminology.kemkes.go.id/CodeSystem/kptl', code: '10913', display: 'Edukasi Kesehatan Individu' },
    { system: SCT, code: '61310001', display: 'Nutrition education' },
  ]);
  assert.equal(p.performer[0].actor.reference, 'Practitioner/N10000003');
  assert.deepEqual(p.note, [{ text: 'Oralit & makan sedikit-sering' }]);
});

test('QuestionnaireResponse Q0007: Sesuai/Tidak Sesuai (OV000052/53), klinis boolean = ADA masalah, resep MedicationRequest terkirim', () => {
  const qr = byType(buildKlinis(data(), ctx()).bundle, 'QuestionnaireResponse')[0];
  assert.equal(qr.questionnaire, 'https://fhir.kemkes.go.id/Questionnaire/Q0007');
  assert.equal(qr.status, 'completed');
  assert.equal(qr.author.reference, 'Practitioner/N10000020');
  const adm = qr.item.find((i) => i.linkId === '1');
  assert.deepEqual(adm.item.find((i) => i.linkId === '1.1').answer, [{ valueCoding: { system: 'http://terminology.kemkes.go.id/CodeSystem/clinical-term', code: 'OV000052', display: 'Sesuai' } }]);
  assert.equal(adm.item.find((i) => i.linkId === '1.4').answer[0].valueCoding.code, 'OV000053');
  const klinis = qr.item.find((i) => i.linkId === '3');
  assert.deepEqual(klinis.item.find((i) => i.linkId === '3.2').answer, [{ valueBoolean: false }], 'tidak ada duplikasi');
  assert.deepEqual(klinis.item.find((i) => i.linkId === '3.3').answer, [{ valueBoolean: true }], 'ADA alergi/ROTD');
  assert.deepEqual(qr.item.find((i) => i.linkId === '4').answer, [{ valueReference: { reference: 'MedicationRequest/mr-91' } }], 'hanya MR yang sudah terkirim');
  assert.deepEqual(itemTelaahResep({}), []);
});

test('NutritionOrder: oralDiet.type SNOMED dari pemetaan DIET; tanpa pemetaan → teks + peringatan', () => {
  const r = buildKlinis(data(), ctx());
  const no = byType(r.bundle, 'NutritionOrder')[0];
  assert.equal(no.intent, 'order');
  assert.equal(no.status, 'active');
  assert.deepEqual(no.oralDiet.type[0].coding.map((c) => c.code), ['436721000124103', '1055200005']);
  assert.match(no.oralDiet.instruction, /Bentuk: LUNAK; 2100 kkal\/hari/);
  assert.deepEqual(no.patient, { reference: 'Patient/P02478375538', display: 'BUDI' });
  assert.equal(no.orderer.reference, 'Practitioner/N10000004');
  const d = data();
  d.diet[0].kode = [];
  const r2 = buildKlinis(d, ctx());
  assert.deepEqual(byType(r2.bundle, 'NutritionOrder')[0].oralDiet.type, [{ text: 'Diet Tinggi Kalori Tinggi Protein' }]);
  assert.ok(r2.warnings.some((w) => /belum dipetakan ke SNOMED/.test(w)));
});

test('KLINIS: idempoten (yang sudah terkirim dilewati), tanpa Encounter → prasyarat, tanpa data → tidak ada bundle', () => {
  const sent = ctx();
  sent.sent.add('kunjungan_terkode:1:Condition');
  sent.sentIds.set('kunjungan_terkode:1:Condition', 'c-ku');
  const r = buildKlinis(data(), sent);
  assert.ok(!r.meta.some((m) => m.entitas === 'kunjungan_terkode' && m.entitas_id === 1));
  assert.ok(buildKlinis(data(), ctx({ encounterId: null })).missing.some((m) => /Encounter/.test(m)));
  const kosong = buildKlinis(data({ terkode: [], triase: [], rencana: [], telaah: [], diet: [], kunjungan: { ...data().kunjungan, keadaan_pulang: 'BELUM_SEMBUH' } }), ctx());
  assert.equal(kosong.bundle, null);
  assert.deepEqual(kosong.missing, []);
});

test('TINDAK_LANJUT: rawat inap 737481003 + SPRI (Kemkes inpatient-admission/spri, basedOn) + rujukan 737492002', () => {
  const { bundle, missing, warnings } = buildTindakLanjut(data(), ctx());
  assert.deepEqual(missing, []);
  const srs = byType(bundle, 'ServiceRequest');
  const ri = srs.find((s) => s.code.coding[0].code === '737481003');
  assert.deepEqual(ri.category, [{ coding: [{ system: SCT, code: '3457005', display: 'Patient referral' }] }]);
  assert.equal(ri.intent, 'original-order');
  assert.equal(ri.requester.reference, 'Practitioner/N10000001');
  assert.deepEqual(ri.reasonReference, [{ reference: 'Condition/cond-20', display: 'A09 Diare' }]);
  assert.equal(ri.identifier[0].system, `http://sys-ids.kemkes.go.id/servicerequest/${ORG}`);
  const spri = srs.find((s) => s.code.coding[0].code === 'spri');
  assert.deepEqual(spri.category[0].coding[0], { system: 'http://terminology.kemkes.go.id', code: 'inpatient-admission', display: 'Inpatient Admission' });
  assert.equal(spri.identifier[0].value, '0301R0011126K000001');
  const riEntry = bundle.entry.find((e) => e.resource === ri);
  assert.deepEqual(spri.basedOn, [{ reference: riEntry.fullUrl }]);
  const ruj = srs.find((s) => s.code.coding[0].code === '737492002');
  assert.deepEqual(ruj.locationCode, [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v3-RoleCode', code: 'HOSP', display: 'Hospital' }] }]);
  assert.deepEqual(ruj.performer, [{ display: 'RSUP Dr. Sardjito' }]);
  assert.ok(warnings.some((w) => /performer berupa nama faskes/.test(w)));
});

test('TINDAK_LANJUT kontrol ulang: dari tanggal kontrol resume (cara pulang KONTROL) bila tanpa surat kontrol BPJS', () => {
  const d = data({ tindakLanjut: { rawatInap: null, spri: [], kontrol: [], rujukan: [] }, resume: { data: { tanggal_kontrol: '2026-11-18' } } });
  d.kunjungan.cara_pulang = 'KONTROL';
  const sr = byType(buildTindakLanjut(d, ctx()).bundle, 'ServiceRequest');
  assert.equal(sr.length, 1);
  assert.equal(sr[0].code.coding[0].code, '185389009');
  assert.equal(sr[0].occurrenceDateTime, '2026-11-17T17:00:00+00:00', 'tanggal kontrol 00:00 WIB → UTC');
  assert.equal(sr[0].locationCode[0].coding[0].code, 'OF');
  d.kunjungan.cara_pulang = 'ATAS_PERSETUJUAN';
  assert.equal(buildTindakLanjut(d, ctx()).bundle, null);
});

test('Validasi kode terminologi (validator bersama): SNOMED Verhoeff, LOINC & jawaban LA', () => {
  assert.equal(kodeValid('SNOMED', '386661006'), true);
  assert.equal(kodeValid('SNOMED', '386661007'), false, 'digit cek salah');
  assert.equal(kodeValid('SNOMED', '435771000124106'), true, 'SCTID extension 18 digit');
  assert.equal(kodeValid('LOINC', '75910-0'), true);
  assert.equal(kodeValid('LOINC', '75910-1'), false);
  assert.equal(kodeValid('LOINC', 'LA6112-2'), true);
  assert.equal(kodeValid('KEMKES', 'TK000068'), true);
  assert.equal(kodeValid('KEMKES', 'a b'), false);
  assert.equal(kodeValid('KPTL', '10913'), true);
});

// ---- Pengiriman bundle lewat klien (fetch tiruan) ----------------------------
test('Bundle KLINIS dikirim sebagai transaction (POST ke base URL) dengan token Bearer; respons memetakan ID resource', async () => {
  client.clearTokenCache();
  const calls = [];
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body });
    if (String(url).includes('/accesstoken')) return new Response(JSON.stringify({ access_token: 'tok-k', expires_in: '3599' }), { status: 200 });
    const b = JSON.parse(init.body);
    return new Response(JSON.stringify({ resourceType: 'Bundle', type: 'transaction-response', entry: b.entry.map((e, i) => ({ response: { status: '201 Created', location: `${e.resource.resourceType}/id-${i}/_history/1` } })) }), { status: 200 });
  };
  try {
    const { bundle, meta } = buildKlinis(data(), ctx());
    const cfg = { kode: 'SATUSEHAT', aktif: true, mode: 'DEV', konfigurasi: { auth_url: 'https://auth.uji/oauth2/v1', base_url: 'https://fhir.uji/fhir-r4/v1', organization_id: ORG, client_id: 'cid' }, rahasia: { client_secret: 'x' } };
    const res = await client.fhirRequest('POST', '', bundle, { cfg }); // sama dengan satusehat.service.js
    const api = calls.find((c) => !c.url.includes('accesstoken'));
    assert.equal(api.url, 'https://fhir.uji/fhir-r4/v1');
    assert.equal(api.method, 'POST');
    assert.equal(api.headers.Authorization, 'Bearer tok-k');
    const sent = JSON.parse(api.body);
    assert.equal(sent.type, 'transaction');
    assert.equal(sent.entry.length, meta.length);
    assert.ok(sent.entry.every((e) => e.request.method === 'POST' && e.fullUrl.startsWith('urn:uuid:')));
    assert.equal(res.entry.length, meta.length);
    const types = new Set(sent.entry.map((e) => e.resource.resourceType));
    for (const t of ['Condition', 'Observation', 'ClinicalImpression', 'CarePlan', 'Procedure', 'QuestionnaireResponse', 'NutritionOrder']) assert.ok(types.has(t), `${t} ada di bundle`);
  } finally {
    globalThis.fetch = orig;
  }
});
