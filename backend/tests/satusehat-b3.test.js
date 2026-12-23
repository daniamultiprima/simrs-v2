/**
 * Uji builder paket B3 (fungsi MURNI, TANPA jaringan & TANPA database):
 *   N1-10 SATUSEHAT Rujukan v6.1  · N2-15 Kefarmasian v1.3 · N2-16a TTE v1.1 · N2-16b Klaim BPJS V2.
 *   node --test tests/satusehat-b3.test.js
 * Kode yang diuji persis dari playbook (lihat kepala berkas builders/*.js).
 */
process.env.NODE_ENV = 'test';
process.env.DB_HOST = '127.0.0.1';
process.env.DB_PORT = '9';
process.env.DB_NAME = 'tidak_dipakai';

import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const R = await import('../src/modules/satusehat/builders/rujukan.js');
const F = await import('../src/modules/satusehat/builders/kefarmasian.js');
const T = await import('../src/modules/satusehat/builders/tte.js');
const K = await import('../src/modules/satusehat/builders/klaim-bpjs.js');
const { FHIR_UTC_RE } = await import('../src/modules/satusehat/fhir.util.js');
const { pool } = await import('../src/db/pool.js');
after(async () => pool.end().catch(() => {}));

const ORG = '10000004';
const KEMKES = 'http://terminology.kemkes.go.id';
const SCT = 'http://snomed.info/sct';
const pasien = { ihs: 'P02478375538', nama: 'BUDI' };
const kode = (cc) => (cc?.coding ?? []).map((c) => `${c.system}|${c.code}`);

// ---------------------------------------------------------------- RUJUKAN
test('Rujukan: Task pra permintaan (Tabel 2) — kode, status, requester/owner Organization, diagnosis primer ICD-10', () => {
  const t = R.buildTaskPraPermintaan({ orgId: ORG, encounterId: 'enc-1', diagnosis: { kode: 'I21.9', nama: 'Acute myocardial infarction' }, waktu: '2026-11-17 10:00:00' });
  assert.equal(t.resourceType, 'Task');
  assert.equal(t.status, 'requested');
  assert.equal(t.intent, 'instance-order');
  assert.equal(t.priority, 'routine');
  assert.deepEqual(kode(t.code), [`${KEMKES}|referral-pre-request`]);
  assert.equal(t.code.coding[0].display, 'Referral pre request');
  assert.equal(t.requester.reference, `Organization/${ORG}`);
  assert.equal(t.owner.reference, `Organization/${ORG}`);
  assert.equal(t.encounter.reference, 'Encounter/enc-1');
  assert.match(t.authoredOn, FHIR_UTC_RE);
  assert.equal(t.authoredOn, '2026-11-17T03:00:00+00:00');
  assert.deepEqual(kode(t.input[0].type), [`${KEMKES}|primary-diagnosis`]);
  assert.deepEqual(t.input[0].valueCoding, { system: 'http://hl7.org/fhir/sid/icd-10', code: 'I21.9', display: 'Acute myocardial infarction' });
});

const kriteriaQ = {
  resourceType: 'Questionnaire',
  id: 'q-kriteria',
  url: 'https://fhir.kemkes.go.id/Questionnaire/kriteria-rujukan',
  item: [
    { linkId: '1', text: 'Sudah diberi terapi awal?', type: 'boolean', required: true },
    { linkId: '2', text: 'Upaya diagnosis', type: 'choice', required: true, answerOption: [{ valueCoding: { system: SCT, code: '1', display: 'EKG' } }, { valueString: 'Laboratorium' }] },
    { linkId: '3', text: 'Catatan', type: 'string' },
    { linkId: '4', text: 'Grup', type: 'group', item: [{ linkId: '4.1', text: 'Skor', type: 'integer', required: true }] },
  ],
};
const taskKriteria = {
  resourceType: 'Task',
  id: 'task-kriteria',
  status: 'completed',
  contained: [kriteriaQ, { resourceType: 'Questionnaire', id: 'q-area', item: [{ linkId: 'a', text: 'Wilayah', type: 'choice', required: true, answerOption: [{ valueCoding: { system: 'x', code: '3471', display: 'Kota Yogyakarta' } }] }] }],
  output: [
    { type: { coding: [{ system: KEMKES, code: 'referral-criteria' }] }, valueReference: { reference: '#q-kriteria' } },
    { type: { coding: [{ system: KEMKES, code: 'area' }] }, valueReference: { reference: '#q-area' } },
  ],
};

test('Rujukan: respon kriteria → Questionnaire kriteria & jejaring wilayah dari Task.contained', () => {
  const b = R.bacaTaskSatusehat(taskKriteria);
  assert.equal(b.taskId, 'task-kriteria');
  assert.equal(b.kriteria.id, 'q-kriteria');
  assert.equal(b.area.id, 'q-area');
});

test('Rujukan: QuestionnaireResponse — tipe jawaban, grup bersarang, wajib & opsi tidak valid ditolak', () => {
  const ok = R.buildQuestionnaireResponse(kriteriaQ, { 1: true, 2: R.kunciOpsi(kriteriaQ.item[1].answerOption[0]), 4.1: '7' }, { id: 'qr-kriteria', pasienIhs: pasien.ihs });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.qr.questionnaire, kriteriaQ.url);
  assert.equal(ok.qr.status, 'completed');
  assert.deepEqual(ok.qr.item[0].answer, [{ valueBoolean: true }]);
  assert.deepEqual(ok.qr.item[1].answer, [{ valueCoding: { system: SCT, code: '1', display: 'EKG' } }]);
  assert.deepEqual(ok.qr.item[2].item[0].answer, [{ valueInteger: 7 }]);
  const gagal = R.buildQuestionnaireResponse(kriteriaQ, { 2: 'tidak-ada' }, {});
  assert.ok(gagal.errors.some((e) => e.includes('Sudah diberi terapi awal')));
  assert.ok(gagal.errors.some((e) => e.includes('Upaya diagnosis')));
  assert.ok(gagal.errors.some((e) => e.includes('Skor')));
});

test('Rujukan: Task pencarian kandidat (Tabel 4) — contained QR, tipe perawatan SNOMED 119270007, kelompok layanan TK000562→TK0005xx', () => {
  const { task, errors } = R.buildTaskPencarian({
    orgId: ORG,
    encounterId: 'enc-1',
    pasienIhs: pasien.ihs,
    primer: { kode: 'I21.9', nama: 'AMI' },
    sekunder: [{ kode: 'E11.9', nama: 'DM' }],
    kriteria: { questionnaire: kriteriaQ, jawaban: { 1: false, 2: R.kunciOpsi(kriteriaQ.item[1].answerOption[1]), 4.1: 3 } },
    area: { questionnaire: taskKriteria.contained[1], jawaban: { a: 'x|3471' } },
    tipePerawatan: 'RAWAT_INAP',
    kelompokLayanan: 'TK000563',
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(kode(task.code), [`${KEMKES}|request-referral-candidate`]);
  assert.equal(task.for.reference, `Patient/${pasien.ihs}`);
  assert.deepEqual(task.contained.map((c) => c.id), ['qr-kriteria', 'qr-area']);
  const tipe = (c) => task.input.filter((i) => i.type.coding[0].code === c);
  assert.equal(tipe('primary-diagnosis').length, 1);
  assert.equal(tipe('secondary-diagnosis')[0].valueCoding.code, 'E11.9');
  assert.equal(tipe('referral-criteria')[0].valueReference.reference, '#qr-kriteria');
  assert.equal(tipe('area')[0].valueReference.reference, '#qr-area');
  assert.deepEqual(tipe('119270007')[0].valueCoding, { system: SCT, code: '737481003', display: 'Inpatient care management' });
  assert.deepEqual(tipe('TK000562')[0].valueCoding, { system: KEMKES, code: 'TK000563', display: 'Kelompok Layanan Jantung dan Pembuluh Darah' });
  // Maternal → input tipe perawatan rawat inap (hanya 3 kode di Tabel 4).
  assert.equal(R.kodeTipeInput('MATERNAL').code, '737481003');
  assert.equal(R.kodeTipeInput('RAWAT_DARURAT').code, '385868005');
  assert.equal(R.KELOMPOK_LAYANAN.length, 24);
  assert.equal(R.KELOMPOK_LAYANAN.at(-1).code, 'TK000586');
});

test('Rujukan: rekomendasi kandidat — Organization, jarak km, strata, kode BPJS, bed-availability', () => {
  const b = R.bacaTaskSatusehat({
    id: 'rek-1',
    output: [
      {
        type: { coding: [{ system: KEMKES, code: 'candidate-referral-facility' }] },
        valueReference: { reference: 'Organization/100026489', display: 'RSUP Dr. Sardjito' },
        extension: [{ url: 'https://fhir.kemkes.go.id/r4/StructureDefinition/providerAttribute', extension: [
          { url: 'distance', valueQuantity: { value: 4.2, unit: 'km', system: 'http://unitofmeasure.org', code: 'km' } },
          { url: 'strata', valueCode: 'paripurna' },
          { url: 'bpjs-code', valueCode: '0401R001' },
        ] }, { url: 'https://fhir.kemkes.go.id/r4/StructureDefinition/bed-availability', valueInteger: 3 }],
      },
      { type: { coding: [{ system: KEMKES, code: 'candidate-referral-facility' }] }, valueReference: { reference: 'Practitioner/x' } },
    ],
  });
  assert.equal(b.kandidat.length, 1);
  assert.deepEqual({ ...b.kandidat[0], tempat_tidur: undefined }, { org_id: '100026489', nama: 'RSUP Dr. Sardjito', jarak: 4.2, jarak_satuan: 'km', strata: 'paripurna', kode_bpjs: '0401R001', tempat_tidur: undefined });
  assert.equal(b.kandidat[0].tempat_tidur.valueInteger, 3);
});

test('Rujukan: CarePlan rencana rujukan (Tabel 6 butir 3) & ServiceRequest (Lampiran 1–3, asuransi, transportasi)', () => {
  const cp = R.buildCarePlanRujukan({ orgId: ORG, tipePerawatan: 'RAWAT_DARURAT', pasien, encounterId: 'enc-1', kondisi: [{ reference: 'Condition/c1' }], penulis: { ihs: 'N1', nama: 'dr. A' }, waktu: '2026-11-17 10:00:00', judul: 'Rencana' });
  assert.deepEqual(cp.identifier, [{ system: 'http://sys-ids.kemkes.go.id/careplan/authoring-organization', value: ORG }]);
  assert.deepEqual(cp.category.map(kode), [[`${KEMKES}|TK000068`], [`${SCT}|3457005`]]);
  assert.equal(cp.status, 'active');
  assert.equal(cp.intent, 'plan');
  assert.equal(cp.contributor[0].reference, `Organization/${ORG}`);
  assert.equal(cp.author.reference, 'Practitioner/N1');
  assert.equal(cp.activity[0].detail.kind, 'ServiceRequest');
  assert.equal(cp.activity[0].detail.status, 'not-started');

  const { resource: sr, errors } = R.buildServiceRequestRujukan({
    orgId: ORG, tipePerawatan: 'RAWAT_JALAN', pasien, encounterId: 'enc-1', orgTujuan: '100026489', namaTujuan: 'RSUP', faskesTipe: 'FKRTL',
    transportasi: '1285128001', noAmbulans: 'AB 1234 XY', jenisNakes: '309343006', kondisi: [{ reference: 'Condition/c1' }],
    careplanRef: { reference: 'urn:uuid:x' }, noKartu: '0001234567890', orgAsuransi: 'BPJS-ORG', noRujukan: 'RJK-1', waktu: '2026-11-17 10:00:00',
  });
  assert.deepEqual(errors, []);
  assert.equal(sr.status, 'active');
  assert.equal(sr.intent, 'original-order');
  assert.deepEqual(sr.category.map(kode), [[`${SCT}|3457005`]]);
  assert.deepEqual(kode(sr.code), [`${SCT}|737492002`]);
  assert.equal(sr.requester.reference, `Organization/${ORG}`);
  assert.equal(sr.performer[0].reference, 'Organization/100026489');
  assert.equal(sr.performerType.coding[0].code, '309343006');
  assert.deepEqual(sr.identifier[1], { system: 'https://sys-ids.kemkes.go.id/insurance-subscriber/BPJS-ORG', value: '0001234567890' });
  assert.deepEqual(sr.locationCode[0].coding[0].code, 'HOSP');
  assert.deepEqual(sr.locationCode[1], { coding: [{ system: SCT, code: '1285128001', display: 'Emergency and resuscitation ambulance' }], text: 'AB 1234 XY' });
  // Rujuk balik: kategori tambahan SR000007.
  const rb = R.buildServiceRequestRujukan({ orgId: ORG, tipePerawatan: 'RAWAT_JALAN', pasien, orgTujuan: 'P1', faskesTipe: 'FKTP', noRujukan: 'RJK-2', waktu: '2026-11-17 10:00:00', rujukBalik: true }).resource;
  assert.deepEqual(rb.category.map(kode), [[`${SCT}|3457005`], ['http://terminology.kemkes.go.id/CodeSystem/clinical-term|SR000007']]);
  assert.equal(rb.locationCode[0].coding[0].code, 'PC');
  // Validasi.
  assert.ok(R.buildServiceRequestRujukan({ orgId: ORG, tipePerawatan: 'RAWAT_JALAN', pasien, noRujukan: 'x', transportasi: '1' }).errors.length >= 2);
});

test('Rujukan: Bundle referral-request (RJ) & referral-approval (RI/IGD) — meta.tag, transaksi, Task per kandidat', () => {
  const cp = R.buildCarePlanRujukan({ orgId: ORG, tipePerawatan: 'RAWAT_JALAN', pasien, kondisi: [], waktu: '2026-11-17 10:00:00', judul: 'x' });
  const sr = R.buildServiceRequestRujukan({ orgId: ORG, tipePerawatan: 'RAWAT_JALAN', pasien, orgTujuan: 'O1', faskesTipe: 'FKRTL', noRujukan: 'R1', waktu: '2026-11-17 10:00:00' }).resource;
  const b1 = R.buildBundlePermintaanRujukan({ careplan: cp, serviceRequest: sr });
  assert.deepEqual(b1.meta.tag, [{ system: KEMKES, code: 'referral-request', display: 'Referral request' }]);
  assert.equal(b1.type, 'transaction');
  assert.deepEqual(b1.entry.map((e) => e.request.method + ' ' + e.request.url), ['POST CarePlan', 'POST ServiceRequest']);
  assert.match(b1.entry[0].fullUrl, /^urn:uuid:[0-9a-f-]{36}$/);
  assert.equal(b1.entry[1].resource.basedOn[0].reference, b1.entry[0].fullUrl);
  // SR yang sudah pernah terkirim (fase TINDAK_LANJUT) diperbarui dengan PUT.
  const b2 = R.buildBundlePermintaanRujukan({ careplan: cp, serviceRequest: sr, serviceRequestId: 'sr-lama' });
  assert.equal(b2.entry[1].request.method, 'PUT');
  assert.equal(b2.entry[1].request.url, 'ServiceRequest/sr-lama');

  const b3 = R.buildBundleTugasRujukan({ orgId: ORG, encounterId: 'enc-1', pasien, kandidat: [{ org_id: 'O1', nama: 'RS A' }, { org_id: 'O2', nama: 'RS B' }], kondisi: [{ reference: 'Condition/c1' }], careplan: cp, rekomendasi: { resourceType: 'Task', id: 'rek-1', status: 'completed' } });
  assert.deepEqual(b3.meta.tag[0].code, 'referral-approval');
  assert.deepEqual(b3.entry.map((e) => e.request.method + ' ' + e.request.url), ['POST CarePlan', 'POST Task', 'POST Task', 'PUT Task/rek-1']);
  const t = b3.entry[1].resource;
  assert.deepEqual(kode(t.code), [`${KEMKES}|referral-approval-request`]);
  assert.equal(t.owner.reference, 'Organization/O1');
  assert.equal(t.requester.reference, `Organization/${ORG}`);
  assert.equal(t.input[0].type.coding[0].code, 'referral-task');
  assert.equal(t.input[0].valueReference.reference, 'Organization/O1');
  assert.equal(t.reasonReference[0].reference, 'Condition/c1');
  assert.equal(t.basedOn[0].reference, b3.entry[0].fullUrl);
});

test('Rujukan: respon faskes rujukan (PATCH replace accepted/rejected + catatan) & pembacaan', () => {
  const ops = R.buildPatchResponTugas('rejected', 'Tempat tidur ICU penuh');
  assert.deepEqual(ops[0], {
    op: 'replace',
    path: '/output',
    value: [{ type: { coding: [{ system: KEMKES, code: 'response-referral-task', display: 'Response referral task' }] }, valueCoding: { system: 'http://hl7.org/fhir/task-status', code: 'rejected', display: 'Rejected' } }],
  });
  assert.deepEqual(ops[1], { op: 'replace', path: '/note', value: [{ text: 'Tempat tidur ICU penuh' }] });
  assert.equal(R.buildPatchResponTugas('accepted').length, 1);
  assert.throws(() => R.buildPatchResponTugas('on-hold'));
  assert.equal(R.bacaTaskSatusehat({ output: ops[0].value }).respon, 'rejected');
  assert.equal(R.nilaiIdentifier({ identifier: [{ system: R.SIS.nomorRujukan, value: 'RJN-001' }] }, R.SIS.nomorRujukan), 'RJN-001');
  const m = R.bacaTaskMasuk({ id: 't1', requester: { reference: 'Organization/O9', display: 'RS Perujuk' }, for: { reference: 'Patient/P1' }, basedOn: [{ reference: 'CarePlan/cp1' }], reasonReference: [{ reference: 'Condition/c', display: 'I21.9' }] });
  assert.deepEqual([m.task_id, m.org_perujuk, m.pasien_ihs, m.careplan_id], ['t1', 'O9', 'P1', 'cp1']);
  const s = R.bacaServiceRequestMasuk({ id: 's1', identifier: [{ system: R.SIS.nomorRujukBalik, value: 'SRB-9' }], code: { coding: [{ system: SCT, code: '737492002' }] }, category: [{ coding: [{ code: 'SR000007' }] }], subject: { reference: 'Patient/P1' }, performer: [{ reference: `Organization/${ORG}` }] });
  assert.equal(s.nomor_rujukan, 'SRB-9');
  assert.equal(s.tipe_perawatan, 'RAWAT_JALAN');
  assert.equal(s.rujuk_balik, true);
});

// ---------------------------------------------------------------- KEFARMASIAN
test('Kefarmasian: DocumentReference resep (Tabel 11) — LOINC 57833-6, coverage-type BPJS-K + SEP, documentformat DF000001–3, context.related MedicationRequest', () => {
  const doc = F.buildDocumentReferenceResep({
    orgId: ORG, resep: { no_resep: 'RSP-1', waktu_resep: '2026-11-17 09:00:00' }, pasien, dokter: { ihs: 'N1', nama: 'dr. A' }, encounterId: 'enc-1', mrIds: ['mr-1', 'mr-2'],
    jenisPenjamin: 'BPJS', noSep: '0301R0011126V000001', tautan: { homepage: 'https://rs.id', emergensi: 'https://wa.me/1', konfirmasi: 'https://wa.me/2' }, rsNama: 'RS Uji',
  });
  assert.equal(doc.status, 'current');
  assert.deepEqual(kode(doc.type), ['http://loinc.org|57833-6']);
  assert.deepEqual(doc.identifier, [
    { system: `http://sys-ids.kemkes.go.id/prescription/${ORG}`, use: 'official', value: 'RSP-1' },
    { system: 'http://terminology.kemkes.go.id/CodeSystem/coverage-type', value: 'BPJS-K' },
    { system: `http://sys-ids.kemkes.go.id/claim-number/${ORG}`, value: '0301R0011126V000001' },
  ]);
  assert.equal(doc.custodian.reference, `Organization/${ORG}`);
  assert.deepEqual(doc.content.map((c) => c.format.code), ['DF000001', 'DF000002', 'DF000003']);
  assert.equal(doc.content[0].format.system, 'http://terminology.kemkes.go.id/CodeSystem/documentformat');
  assert.equal(doc.content[2].attachment.url, 'https://wa.me/2');
  assert.deepEqual(doc.context.related, [{ reference: 'MedicationRequest/mr-1' }, { reference: 'MedicationRequest/mr-2' }]);
  assert.equal(doc.date, '2026-11-17T02:00:00+00:00');
  // Biaya sendiri tanpa SEP.
  const umum = F.buildDocumentReferenceResep({ orgId: ORG, resep: { no_resep: 'R2', waktu_resep: '2026-11-17 09:00:00' }, pasien, encounterId: 'e', mrIds: ['m'], jenisPenjamin: 'UMUM', noSep: 'X', tautan: { homepage: 'https://rs.id' } });
  assert.deepEqual(umum.identifier.map((i) => i.value), ['R2', 'Biaya-Sendiri']);
});

test('Kefarmasian: prasyarat — BB/TB terkirim, MedicationRequest, tautan kop; NRN dari identifier balikan', () => {
  const dasar = { orgId: ORG, pasien, dokter: { ihs: 'N1' }, encounterId: 'e', mrIds: ['m'], tautan: { homepage: 'https://rs.id' }, jenisPenjamin: 'BPJS', noSep: null };
  const p1 = F.prasyaratResep({ ...dasar, obsTerkirim: new Set(['tanda_vital:29463-7']) });
  assert.deepEqual(p1.missing, ['Observation tinggi badan (LOINC 8302-2) belum terkirim — isi tanda vital BB & TB lalu kirim fase INTI']);
  assert.ok(p1.warnings.some((w) => w.includes('SEP')));
  assert.ok(p1.warnings.some((w) => w.includes('belum lengkap')));
  const p2 = F.prasyaratResep({ ...dasar, mrIds: [], tautan: {}, obsTerkirim: new Set(['tanda_vital:29463-7', 'tanda_vital:8302-2']) });
  assert.equal(p2.missing.length, 2);
  const nrn = F.bacaNomorResepNasional({ identifier: [{ system: `http://sys-ids.kemkes.go.id/prescription/${ORG}`, value: 'RSP-1' }, { system: 'http://sys-ids.kemkes.go.id/national-prescription-number', value: 'NRN-0001' }] }, ORG);
  assert.deepEqual(nrn, { system: 'http://sys-ids.kemkes.go.id/national-prescription-number', value: 'NRN-0001' });
  assert.equal(F.bacaNomorResepNasional({ identifier: [{ system: 'http://terminology.kemkes.go.id/CodeSystem/coverage-type', value: 'BPJS-K' }] }, ORG), null);
});

// ---------------------------------------------------------------- TTE
test('TTE: 23 jenis dokumen fasyankes + pemetaan v2, kode Composition/Consent persis playbook', () => {
  assert.equal(Object.keys(T.JENIS_TTE).length, 22); // 23 jenis − no. 13 Perhitungan Cairan (belum didukung)
  assert.deepEqual(Object.values(T.JENIS_TTE).map((j) => j.no).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]);
  assert.equal(T.JENIS_TTE.GENERAL_CONSENT.type.code, 'general-consent-doc');
  assert.equal(T.JENIS_TTE.GENERAL_CONSENT.category.code, '59284-0');
  assert.equal(T.JENIS_TTE.DNR.scope.code, 'adr');
  assert.equal(T.JENIS_TTE.HENTI_TERAPI.category.code, 'hcd');
  assert.equal(T.JENIS_TTE.PELEPASAN_INFORMASI.category.code, 'npp');
  assert.equal(T.jenisBawaan('CONSENT', 'GENERAL'), 'GENERAL_CONSENT');
  assert.equal(T.jenisBawaan('CONSENT', 'ANESTESI'), 'IC_ANESTESI');
  assert.equal(T.jenisBawaan('TTE', 'RESUME_MEDIS'), 'RESUME');
  assert.equal(T.jenisBawaan('TTE', 'SURAT'), null);
  assert.deepEqual(T.jenisBoleh('TTE', 'HASIL_PENUNJANG'), ['LAB', 'RAD']);
  assert.ok(!T.jenisBoleh('CONSENT', 'GENERAL').includes('RESUME'));
});

test('TTE: agen Provenance — tipe agen & tanda tangan per peran, nakes berbeda per slot, wali/saksi dilewati', () => {
  const a = T.agenProvenance('IC_TINDAKAN', { nakes: [{ ihs: 'N1', nama: 'dr. A' }], pasien, pasienMenandatangani: true });
  assert.deepEqual(a.agent.map((x) => `${x.type.coding[0].code}:${x.who.reference}`), ['attester:Practitioner/N1', 'author:Patient/P02478375538']);
  assert.equal(a.agent[0].type.coding[0].system, 'http://terminology.hl7.org/CodeSystem/provenance-participant-type');
  assert.deepEqual(a.penanda.map((p) => p.tanda_tangan), ['1.2.840.10065.1.12.1.2', '1.2.840.10065.1.12.1.7']);
  assert.ok(a.warnings.some((w) => w.startsWith('Saksi')));
  // Pasien bukan penanda tangan (wali) → tidak dirujuk sebagai Patient.
  const wali = T.agenProvenance('APS', { nakes: [], pasien, pasienMenandatangani: false });
  assert.equal(wali.agent.length, 0);
  // Satu nakes tidak mengisi dua slot nakes berbeda.
  const pulih = T.agenProvenance('KAMAR_PEMULIHAN', { nakes: [{ ihs: 'N1' }], pasien });
  assert.equal(pulih.agent.length, 1);
  assert.equal(pulih.warnings.length, 2);
});

test('TTE: Composition + Consent + Provenance + Task electronic-sign-doc; hasil signed/rejected/exception', () => {
  const comp = T.buildCompositionTte({ orgId: ORG, jenis: 'GENERAL_CONSENT', pasien, encounterId: 'enc-1', penulis: { ihs: 'N1', nama: 'dr. A' }, judul: 'Persetujuan Umum', teks: 'Saya <setuju>', waktu: '2026-11-17 08:00:00', identifierValue: 'TTE-CONSENT-1' });
  assert.deepEqual(kode(comp.type), [`${KEMKES}|general-consent-doc`]);
  assert.equal(comp.status, 'final');
  assert.match(comp.section[0].text.div, /Saya &lt;setuju&gt;/);
  assert.equal(comp.identifier.system, `http://sys-ids.kemkes.go.id/composition/${ORG}`);
  const seksi = T.buildCompositionTte({ orgId: ORG, jenis: 'GRAFIK_INTENSIF', pasien, judul: 'Grafik', waktu: '2026-11-17 08:00:00', seksiEntry: { TTV: [{ reference: 'Observation/o1' }], DIAGNOSIS: [{ reference: 'Condition/c1' }] } });
  assert.deepEqual(seksi.section.map((s) => s.code.coding[0].code), ['8716-3', '29545-1', '10154-3', '30954-2', '48765-2', 'TK000004']);
  assert.deepEqual(seksi.section[0].entry, [{ reference: 'Observation/o1' }]);
  assert.equal(seksi.section[5].code.coding[0].system, KEMKES);
  const consent = T.buildConsentTte({ orgId: ORG, jenis: 'IC_TINDAKAN', pasien, compositionRef: { reference: 'Composition/c1' }, waktu: '2026-11-17 08:00:00', keputusan: 'MENOLAK', identifierValue: 'X' });
  assert.deepEqual(kode(consent.scope), ['http://terminology.hl7.org/CodeSystem/consentscope|treatment']);
  assert.deepEqual(consent.category.map(kode), [['http://loinc.org|64293-4']]);
  assert.equal(consent.policy[0].uri, 'http://satusehat.kemkes.go.id/fhir/consent-policy');
  assert.equal(consent.provision.type, 'deny');
  assert.deepEqual(consent.provision.data, [{ meaning: 'related', reference: { reference: 'Composition/c1' } }]);
  const prov = T.buildProvenanceTte({ targets: [{ reference: 'Composition/c1' }], agent: [{ type: { coding: [{ code: 'author' }] }, who: { reference: 'Practitioner/N1' } }] });
  assert.equal(prov.resourceType, 'Provenance');
  assert.ok(!prov.signature, 'tanda tangan diisi SSM, bukan SIMRS');
  const task = T.buildTaskTte({ orgId: ORG, provenanceId: 'prov-1', pasien, encounterId: 'enc-1', namaDokumen: 'General Consent: Persetujuan Umum' });
  assert.deepEqual(kode(task.code), [`${KEMKES}|electronic-sign-doc`]);
  assert.deepEqual(task.extension, [{ url: 'https://fhir.kemkes.go.id/r4/StructureDefinition/documentName', valueString: 'General Consent: Persetujuan Umum' }]);
  assert.deepEqual(task.input[0], { type: { coding: [{ system: KEMKES, code: 'document-provenance', display: 'Dokumen Provenance' }] }, valueReference: { reference: 'Provenance/prov-1' } });
  assert.equal(T.buildTaskTte({ orgId: ORG, provenanceId: 'p', namaDokumen: 'x' }).code.coding[0].code, 'electronic-sign-doc-out');
  assert.equal(T.bacaHasilTte({ output: [{ type: { coding: [{ system: KEMKES, code: 'signed' }] }, valueReference: { reference: 'Provenance/p' } }] }).status, 'DITANDATANGANI');
  assert.equal(T.bacaHasilTte({ output: [{ type: { coding: [{ code: 'rejected' }] } }] }).status, 'DITOLAK');
  assert.equal(T.bacaHasilTte({ output: [{ type: { coding: [{ system: 'http://hl7.org/fhir/issue-type', code: 'exception' }] } }] }).status, 'GAGAL_TTD');
  assert.equal(T.bacaHasilTte({ status: 'requested' }).status, 'MENUNGGU_TTD');
});

// ---------------------------------------------------------------- KLAIM BPJS
test('Klaim: Coverage search & pilih, Account PBILLACCT, ChargeItem KPTL/KFA + unitPrice/totalPrice, Invoice surcharge', () => {
  assert.equal(K.pathCariCoverage({ pasienIhs: 'P1', orgBpjs: 'B1', noKartu: '0001' }), `/Coverage?patient=P1&identifier=${encodeURIComponent('https://sys-ids.kemkes.go.id/insurance-subscriber/B1|0001')}`);
  const cov = K.pilihCoverage({ entry: [
    { resource: { resourceType: 'Coverage', id: 'c0', status: 'cancelled', subscriberId: '0001' } },
    { resource: { resourceType: 'Coverage', id: 'c1', status: 'active', subscriberId: '0001', class: [{ type: { coding: [{ code: 'class' }] }, value: '1', name: 'Kelas 1' }, { type: { coding: [{ code: 'group' }] }, value: 'ppu-pns', name: 'PNS' }] } },
  ] }, '0001');
  assert.deepEqual(cov, { id: 'c1', status: 'active', subscriberId: '0001', kelas: '1', kelas_nama: 'Kelas 1', jenis_peserta: 'PNS' });
  const acc = K.buildAccount({ orgId: ORG, pasien, coverageId: 'c1', mulai: '2026-11-17 08:00:00', selesai: null, noRegistrasi: 'RJ-1' });
  assert.deepEqual(acc.type.coding[0], { system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode', code: 'PBILLACCT', display: 'patient billing account' });
  assert.deepEqual(acc.coverage, [{ coverage: { reference: 'Coverage/c1' }, priority: 1 }]);
  assert.equal(acc.subject[0].reference, `Patient/${pasien.ihs}`);
  assert.equal(acc.servicePeriod.start, '2026-11-17T01:00:00+00:00');
  const ci = K.buildChargeItem({ orgId: ORG, pasien, encounterId: 'enc-1', accountId: 'a1', item: { kodeSistem: 'KPTL', kode: '10913', display: 'Edukasi', qty: 2, harga: 15000.5, waktu: '2026-11-17 09:00:00', performer: { ihs: 'N1' } } });
  assert.deepEqual(ci.code.coding[0], { system: 'http://terminology.kemkes.go.id/CodeSystem/kptl', code: '10913', display: 'Edukasi' });
  assert.deepEqual(ci.extension, [
    { url: 'https://fhir.kemkes.go.id/r4/StructureDefinition/unitPrice', valueMoney: { value: 15000.5, currency: 'IDR' } },
    { url: 'https://fhir.kemkes.go.id/r4/StructureDefinition/totalPrice', valueMoney: { value: 30001, currency: 'IDR' } },
  ]);
  assert.equal(ci.status, 'billable');
  assert.equal(ci.context.reference, 'Encounter/enc-1');
  assert.equal(ci.performer[0].actor.reference, 'Practitioner/N1');
  assert.deepEqual(ci.quantity, { value: 2 });
  assert.equal(K.buildChargeItem({ orgId: ORG, pasien, encounterId: 'e', item: { kodeSistem: 'KFA', kode: '93000001', display: 'Obat', qty: 1, harga: 1, waktu: '2026-11-17 09:00:00' }, status: 'entered-in-error' }).code.coding[0].system, 'http://sys-ids.kemkes.go.id/kfa');
  const inv = K.buildInvoice({ orgId: ORG, pasien, accountId: 'a1', tanggal: '2026-11-17 12:00:00', lines: [{ chargeItemId: 'ci1', kodeSistem: 'KPTL', kode: '10913', display: 'Edukasi', total: 30001 }, { chargeItemId: 'ci2', kodeSistem: 'KFA', kode: '93000001', display: 'Obat', total: 1000 }] });
  assert.equal(inv.status, 'issued');
  assert.equal(inv.lineItem[1].sequence, 2);
  assert.equal(inv.lineItem[0].chargeItemReference.reference, 'ChargeItem/ci1');
  assert.equal(inv.lineItem[0].priceComponent[0].type, 'surcharge');
  assert.deepEqual(inv.totalNet, { value: 31001, currency: 'IDR' });
});

test('Klaim: CoverageEligibilityRequest + QuestionnaireResponse Q0006 (linkId 1–14) & No. SEP balikan', () => {
  const dasar = {
    orgId: ORG, orgBpjs: 'B1', pasien, noKartu: '0001234567890', coverageId: 'c1', locationId: 'loc-1', petugas: { ihs: 'N9', nama: 'Petugas' },
    diagnosaAwal: { kode: 'J18.9', nama: 'Pneumonia' }, jenisPelayanan: 'RJ', tanggalSep: '2026-11-17',
    rujukan: { asal: 'FKTP', tanggal: '2026-11-16', nomor: '0101U0011126Y000001', ppkOrgId: 'P1', ppkNama: 'Puskesmas A' },
    poli: { kode: 'INT', nama: 'Penyakit Dalam', eksekutif: false },
    kll: { jaminan: true, tanggal: '2026-11-15', suplesi: false, provinsi: '34', kabupaten: '3471', kecamatan: '347101' },
    skdp: { nomor: 'SK-1', dpjp: { ihs: 'N1', nama: 'dr. A' } },
  };
  const { resource: r, errors } = K.buildEligibilityRequest(dasar);
  assert.deepEqual(errors, []);
  assert.deepEqual(r.identifier[0], { system: 'https://sys-ids.kemkes.go.id/insurance-number/B1', value: '0001234567890', period: { start: '2026-11-17' } });
  assert.equal(r.facility.reference, 'Location/loc-1');
  assert.equal(r.insurance[0].coverage.reference, 'Coverage/c1');
  assert.equal(r.enterer.reference, 'Practitioner/N9');
  assert.equal(r.insurer.reference, 'Organization/B1');
  assert.equal(r.item[0].diagnosis[0].diagnosisCodeableConcept.coding[0].code, 'J18.9');
  const qr = r.contained[0];
  assert.equal(qr.questionnaire, 'https://fhir.kemkes.go.id/Questionnaire/Q0006');
  assert.equal(r.supportingInfo[0].information.reference, '#q0006');
  const ids = qr.item.map((i) => i.linkId);
  assert.deepEqual(ids, ['1', '2', '4', '5', '6', '7', '9', '11', '13', '14']);
  assert.deepEqual(qr.item[0].answer[0].valueCoding, { system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode', code: 'AMB', display: 'ambulatory' });
  assert.deepEqual(qr.item[1].item.map((i) => i.linkId), ['2.1', '2.2', '2.3', '2.4']);
  assert.equal(qr.item[1].item[0].answer[0].valueCoding.system, 'http://terminology.kemkes.go.id/CodeSystem/organization-type');
  assert.equal(qr.item[2].item[0].answer[0].valueCoding.system, 'http://terminology.kemkes.go.id/CodeSystem/clinical-speciality');
  assert.deepEqual(qr.item.find((i) => i.linkId === '13').item.map((i) => i.answer[0].valueCoding.code), ['34', '3471', '347101']);
  assert.equal(qr.item.find((i) => i.linkId === '14').item[1].answer[0].valueReference.reference, 'Practitioner/N1');
  // Validasi.
  const salah = K.buildEligibilityRequest({ ...dasar, noKartu: '123', poli: null, kll: { jaminan: true }, coverageId: null });
  assert.ok(salah.errors.length >= 4);
  assert.deepEqual(K.bacaEligibilitas({ id: 'cer', outcome: 'complete', disposition: 'OK', identifier: [{ system: 'http://sys-ids.kemkes.go.id/jkn-claim-number', value: '0301R0011126V000099' }] }).no_sep, '0301R0011126V000099');
  const cr = K.ringkasClaimResponse({ id: 'cr1', outcome: 'complete', item: [{ itemSequence: 1, adjudication: [{ category: { coding: [{ code: 'copay' }] }, amount: { value: 50000 } }, { category: { coding: [{ code: 'benefit' }] }, amount: { value: 100000 } }] }] });
  assert.equal(cr.excess, 50000);
  assert.equal(cr.items[0].disetujui, 100000);
});
