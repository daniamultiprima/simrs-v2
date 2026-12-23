/**
 * Uji pembangun bundle FHIR SATUSEHAT (fungsi murni, tanpa database & jaringan).
 *   node --test tests/satusehat-bundle.test.js
 * Struktur yang diuji mengikuti Playbook & koleksi Postman resmi SATUSEHAT
 * (lihat docs/SATUSEHAT.md).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildInti, buildPenunjang, buildObat, buildAlergi, buildResume, VITAL_LOINC, parseSigna, ruteAtc, bentukSediaan, jenisSpesimen, kategoriAlergi } from '../src/modules/satusehat/bundle.builder.js';
import { FHIR_DATETIME_RE, FHIR_UTC_RE, fhirDateTime, fhirDate, parseResponseRef, kelasLayanan, administrativeCode } from '../src/modules/satusehat/fhir.util.js';
import { toSiranapPayload, bacaRespon, cariIdTtt } from '../src/modules/siranap/module.js';
import { indikatorRuang, periodeRL, KELOMPOK_UMUR, top10 } from '../src/modules/pelaporan/rl.service.js';

const ORG = '10000004';

function fixture() {
  return {
    kunjungan: { id: 11, no_registrasi: 'RJ-20261104-0001', jenis: 'RJ', status: 'SELESAI', waktu_daftar: '2026-11-04 08:00:00', waktu_mulai: '2026-11-04 08:30:00', waktu_selesai: '2026-11-04 09:00:00', cara_pulang: 'ATAS_PERSETUJUAN' },
    pasien: { id: 5, ihs: 'P02478375538', nama: 'BUDI SANTOSO', alergi: 'Amoxicillin', alergi_kfa: { kode: '93001234', nama: 'Amoxicillin 500 mg Kapsul' } },
    dokter: { id: 2, ihs: 'N10000001', nama: 'dr. Andi' },
    location: { id: 'b017aa54-f1df-4ec2-9d84-8823815d7228', nama: 'Poli Umum' },
    diagnosa: [
      { id: 21, kode: 'I10', nama: 'Hipertensi esensial', tipe: 'SEKUNDER', created_at: '2026-11-04 08:50:00' },
      { id: 20, kode: 'E11.9', nama: 'DM tipe 2', tipe: 'PRIMER', created_at: '2026-11-04 08:45:00' },
    ],
    ttv: [{ id: 31, waktu: '2026-11-04 08:35:00', sistolik: 150, diastolik: 95, nadi: 88, respirasi: null, suhu: 36.8, spo2: 98, berat_badan: null, tinggi_badan: null, petugas: { ihs: null, nama: 'Ns. Dewi' } }],
    prosedur: [{ id: 41, kode: '89.52', nama: 'EKG', waktu: '2026-11-04 08:40:00', dokter: { ihs: 'N10000001', nama: 'dr. Andi' } }],
    orders: [
      {
        id: 51, no_order: 'LAB-20261104-0001', jenis: 'LAB', prioritas: 'RUTIN', waktu_order: '2026-11-04 08:45:00', waktu_sampel: '2026-11-04 08:50:00', waktu_selesai: '2026-11-04 09:30:00',
        dokter: { ihs: 'N10000001', nama: 'dr. Andi' }, validator: { ihs: 'N10000009', nama: 'dr. PK' },
        items: [{ id: 61, layanan_nama: 'Darah Rutin', loinc: '58410-2', hasil: [
          { id: 71, parameter_nama: 'Hemoglobin', loinc: '718-7', nilai: '13.1', satuan: 'g/dL', nilai_rujukan: '12–17.5', flag: 'N', tipe_hasil: 'ANGKA' },
          { id: 72, parameter_nama: 'Leukosit', loinc: null, nilai: '12', satuan: '10³/µL', flag: 'H', tipe_hasil: 'ANGKA' },
        ] }],
      },
      {
        id: 52, no_order: 'RAD-20261104-0001', jenis: 'RADIOLOGI', prioritas: 'CITO', waktu_order: '2026-11-04 08:46:00', waktu_selesai: '2026-11-04 09:40:00',
        dokter: { ihs: 'N10000001', nama: 'dr. Andi' }, validator: { ihs: 'N10000010', nama: 'dr. Rad' },
        items: [{ id: 62, layanan_nama: 'Thorax PA', loinc: '24648-8', acsn: 'R2611040000062', imagingstudy_id: 'img-77', hasil_teks: 'Cor & pulmo normal', kesan: 'Normal', hasil: [] }],
      },
    ],
    reseps: [
      {
        id: 81, no_resep: 'RSP-20261104-0001', jenis: 'RAWAT_JALAN', waktu_resep: '2026-11-04 08:55:00', waktu_siap: '2026-11-04 09:10:00', waktu_serah: '2026-11-04 09:20:00',
        dokter: { ihs: 'N10000001', nama: 'dr. Andi' }, apoteker: { ihs: 'N10000020', nama: 'apt. Fajar' }, depo_location: { id: 'loc-farmasi', nama: 'Depo Farmasi RJ' },
        items: [
          { id: 91, barang_nama: 'Amlodipine 5 mg', kfa: '93001019', qty: 30, qty_diberikan: 30, signa: '1x1', rute: null, satuan: 'Tablet', bentuk: 'Tablet' },
          { id: 92, barang_nama: 'Vitamin X', kfa: null, qty: 10, qty_diberikan: 10, signa: '1x1', satuan: 'Tablet' },
        ],
      },
    ],
    resume: { id: 101, waktu: '2026-11-04 09:00:00', data: { indikasi_rawat: 'Kontrol <HT>', kondisi_pulang: 'Baik' } },
  };
}

const ctx = (extra = {}) => ({ orgId: ORG, sent: new Set(), sentIds: new Map(), ...extra });
const DT_KEYS = /(DateTime|Date|^date|^start|^end|authoredOn|issued|whenHandedOver|whenPrepared|receivedTime)$/;
const allDatetimes = (obj, out = []) => {
  if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === 'string' && DT_KEYS.test(k)) out.push(v);
      else allDatetimes(v, out);
    }
  }
  return out;
};

test('fhirDateTime: waktu lokal RS → UTC "+00:00" (standar dokumentasi SATUSEHAT)', () => {
  assert.equal(fhirDateTime('2026-11-04 08:00:05', '+07:00'), '2026-11-04T01:00:05+00:00');
  assert.equal(fhirDateTime('2026-11-04 03:00:00', '+07:00'), '2026-11-03T20:00:00+00:00', 'melewati tengah malam');
  assert.equal(fhirDateTime('2026-11-04 10:00:00', '+08:00'), '2026-11-04T02:00:00+00:00', 'WITA');
  assert.equal(fhirDateTime('2026-11-04', '+07:00'), '2026-11-03T17:00:00+00:00');
  assert.equal(fhirDateTime(new Date(Date.UTC(2026, 10, 4, 1, 2, 3))), '2026-11-04T01:02:03+00:00');
  assert.equal(fhirDateTime(null), null);
  assert.equal(fhirDateTime('bukan tanggal'), null);
  assert.match(fhirDateTime('2026-11-04 08:00:05'), FHIR_UTC_RE);
  assert.equal(fhirDate('2024-12-09 00:00:00'), '2024-12-09');
});

test('INTI (Encounter belum ada): Encounter finished di awal bundle, struktur sesuai playbook RJ', () => {
  const b = buildInti(fixture(), ctx());
  assert.deepEqual(b.missing, []);
  const e = b.bundle.entry;
  assert.equal(b.bundle.resourceType, 'Bundle');
  assert.equal(b.bundle.type, 'transaction');
  assert.equal(e.length, b.meta.length, 'meta harus sejajar dengan entry');
  for (const x of e) {
    assert.match(x.fullUrl, /^urn:uuid:[0-9a-f-]{36}$/);
    assert.deepEqual(x.request, { method: 'POST', url: x.resource.resourceType }, 'bundle hanya memakai POST');
  }
  const enc = e[0].resource;
  assert.equal(enc.resourceType, 'Encounter');
  assert.equal(b.meta[0].status, 'finished');
  assert.deepEqual(enc.identifier, [{ system: `http://sys-ids.kemkes.go.id/encounter/${ORG}`, value: 'RJ-20261104-0001' }]);
  assert.equal(enc.status, 'finished');
  assert.deepEqual(enc.class, { system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode', code: 'AMB', display: 'ambulatory' });
  assert.deepEqual(enc.subject, { reference: 'Patient/P02478375538', display: 'BUDI SANTOSO' });
  assert.deepEqual(enc.participant, [{ type: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v3-ParticipationType', code: 'ATND', display: 'attender' }] }], individual: { reference: 'Practitioner/N10000001', display: 'dr. Andi' } }]);
  assert.deepEqual(enc.period, { start: '2026-11-04T01:00:00+00:00', end: '2026-11-04T02:00:00+00:00' });
  assert.deepEqual(enc.length, { value: 60, unit: 'min', system: 'http://unitsofmeasure.org', code: 'min' });
  assert.deepEqual(enc.statusHistory, [
    { status: 'arrived', period: { start: '2026-11-04T01:00:00+00:00', end: '2026-11-04T01:30:00+00:00' } },
    { status: 'in-progress', period: { start: '2026-11-04T01:30:00+00:00', end: '2026-11-04T02:00:00+00:00' } },
    { status: 'finished', period: { start: '2026-11-04T02:00:00+00:00', end: '2026-11-04T02:00:00+00:00' } },
  ]);
  assert.deepEqual(enc.location[0].location, { reference: 'Location/b017aa54-f1df-4ec2-9d84-8823815d7228', display: 'Poli Umum' });
  assert.deepEqual(enc.location[0].extension[0], {
    url: 'https://fhir.kemkes.go.id/r4/StructureDefinition/ServiceClass',
    extension: [{ url: 'value', valueCodeableConcept: { coding: [{ system: 'http://terminology.kemkes.go.id/CodeSystem/locationServiceClass-Outpatient', code: 'reguler', display: 'Kelas Reguler' }] } }],
  });
  assert.deepEqual(enc.serviceProvider, { reference: `Organization/${ORG}` });
  assert.deepEqual(enc.hospitalization.dischargeDisposition.coding, [{ system: 'http://terminology.hl7.org/CodeSystem/discharge-disposition', code: 'home', display: 'Home' }]);
  // Diagnosis primer (E11.9) harus rank 1 walau id-nya bukan yang pertama.
  const cond = e.filter((x) => x.resource.resourceType === 'Condition');
  assert.equal(cond[0].resource.code.coding[0].code, 'E11.9');
  assert.deepEqual(enc.diagnosis[0], {
    condition: { reference: cond[0].fullUrl, display: 'E11.9 DM tipe 2' },
    use: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/diagnosis-role', code: 'DD', display: 'Discharge diagnosis' }] },
    rank: 1,
  });
  assert.equal(enc.diagnosis[1].rank, 2);
  // Semua resource klinis mereferensikan fullUrl Encounter.
  for (const x of e.slice(1)) assert.equal(x.resource.encounter.reference, e[0].fullUrl);
  for (const d of allDatetimes(b.bundle)) assert.match(d, FHIR_UTC_RE, d);
});

test('INTI: Condition ICD-10 encounter-diagnosis', () => {
  const c = buildInti(fixture(), ctx()).bundle.entry.find((x) => x.resource.resourceType === 'Condition').resource;
  assert.deepEqual(c.clinicalStatus, { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/condition-clinical', code: 'active', display: 'Active' }] });
  assert.deepEqual(c.category, [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/condition-category', code: 'encounter-diagnosis', display: 'Encounter Diagnosis' }] }]);
  assert.deepEqual(c.code, { coding: [{ system: 'http://hl7.org/fhir/sid/icd-10', code: 'E11.9', display: 'DM tipe 2' }] });
  assert.equal(c.recordedDate, '2026-11-04T01:45:00+00:00');
});

test('INTI: TTV → Observation LOINC + UCUM (unit teks & kode sesuai playbook); Procedure ICD-9-CM', () => {
  const e = buildInti(fixture(), ctx()).bundle.entry.map((x) => x.resource);
  const obs = e.filter((r) => r.resourceType === 'Observation');
  assert.deepEqual(obs.map((o) => o.code.coding[0].code).sort(), ['59408-5', '8310-5', '8462-4', '8480-6', '8867-4'].sort());
  const by = (code) => obs.find((o) => o.code.coding[0].code === code);
  assert.deepEqual(by('8480-6').valueQuantity, { value: 150, unit: 'mm[Hg]', system: 'http://unitsofmeasure.org', code: 'mm[Hg]' });
  assert.deepEqual(by('8867-4').valueQuantity, { value: 88, unit: 'beats/min', system: 'http://unitsofmeasure.org', code: '/min' });
  assert.deepEqual(by('8310-5').valueQuantity, { value: 36.8, unit: 'C', system: 'http://unitsofmeasure.org', code: 'Cel' });
  assert.deepEqual(by('59408-5').valueQuantity, { value: 98, unit: '%', system: 'http://unitsofmeasure.org', code: '%' });
  assert.deepEqual(by('8480-6').category, [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'vital-signs', display: 'Vital Signs' }] }]);
  assert.equal(by('8480-6').status, 'final');
  assert.equal(by('8480-6').effectiveDateTime, '2026-11-04T01:35:00+00:00');
  assert.deepEqual(by('8480-6').performer, [{ reference: 'Practitioner/N10000001', display: 'dr. Andi' }], 'petugas tanpa IHS → DPJP');
  const rr = VITAL_LOINC.find((v) => v.key === 'respirasi');
  assert.deepEqual([rr.code, rr.unit, rr.ucum], ['9279-1', 'breaths/min', '/min']);
  assert.deepEqual(VITAL_LOINC.map((v) => v.code), ['8480-6', '8462-4', '8867-4', '9279-1', '8310-5', '59408-5', '29463-7', '8302-2']);
  const proc = e.find((r) => r.resourceType === 'Procedure');
  assert.equal(proc.status, 'completed');
  assert.deepEqual(proc.code, { coding: [{ system: 'http://hl7.org/fhir/sid/icd-9-cm', code: '89.52', display: 'EKG' }] });
  assert.deepEqual(proc.performedPeriod, { start: '2026-11-04T01:40:00+00:00', end: '2026-11-04T01:40:00+00:00' });
  assert.deepEqual(proc.performer, [{ actor: { reference: 'Practitioner/N10000001', display: 'dr. Andi' } }]);
});

test('INTI: prasyarat kurang dilaporkan jelas & bundle tidak dibuat', () => {
  const f = fixture();
  f.pasien.ihs = null;
  f.location = null;
  f.diagnosa = [];
  f.kunjungan.status = 'DILAYANI';
  const b = buildInti(f, ctx());
  assert.equal(b.bundle, null);
  assert.equal(b.missing.length, 4);
  assert.ok(b.missing.some((m) => m.includes('IHS Number')));
  assert.ok(b.missing.some((m) => m.includes('Location')));
  assert.ok(b.missing.some((m) => m.includes('belum selesai')));
  assert.ok(b.missing.some((m) => m.includes('ICD-10')));
});

test('INTI idempoten & Encounter sudah ada: tidak membuat Encounter baru, referensi Encounter/{id}', () => {
  const sent = new Set(['diagnosa:20:Condition', 'diagnosa:21:Condition', 'prosedur:41:Procedure']);
  for (const v of ['8480-6', '8462-4', '8867-4', '8310-5', '59408-5']) sent.add(`tanda_vital:${v}:31:Observation`);
  const b = buildInti(fixture(), ctx({ sent, encounterId: 'enc-1' }));
  assert.equal(b.bundle, null, 'semua sudah terkirim → tidak ada bundle');
  const b2 = buildInti(fixture(), ctx({ sent: new Set(['diagnosa:20:Condition']), encounterId: 'enc-1' }));
  const types = b2.bundle.entry.map((x) => x.resource.resourceType);
  assert.ok(!types.includes('Encounter'), 'Encounter lama tidak dibuat ulang');
  assert.equal(types.filter((t) => t === 'Condition').length, 1);
  assert.equal(b2.bundle.entry[0].resource.encounter.reference, 'Encounter/enc-1');
});

test('LAB: ServiceRequest/Specimen/Observation/DiagnosticReport; parameter tanpa LOINC dilewati', () => {
  const b = buildPenunjang(fixture(), ctx({ encounterId: 'enc-1' }), 'LAB');
  assert.deepEqual(b.missing, []);
  const types = b.bundle.entry.map((x) => x.resource.resourceType);
  assert.deepEqual(types, ['ServiceRequest', 'Specimen', 'Observation', 'DiagnosticReport']);
  const [sr, sp, obs, dr] = b.bundle.entry;
  assert.deepEqual(sr.resource.identifier, [{ system: `http://sys-ids.kemkes.go.id/servicerequest/${ORG}`, value: 'LAB-20261104-0001-61' }]);
  assert.equal(sr.resource.intent, 'original-order');
  assert.deepEqual(sr.resource.category, [{ coding: [{ system: 'http://snomed.info/sct', code: '108252007', display: 'Laboratory procedure' }] }]);
  assert.deepEqual(sr.resource.code.coding, [{ system: 'http://loinc.org', code: '58410-2', display: 'Darah Rutin' }]);
  assert.deepEqual(sp.resource.identifier, [{ system: `http://sys-ids.kemkes.go.id/specimen/${ORG}`, value: 'LAB-20261104-0001-61', assigner: { reference: `Organization/${ORG}` } }]);
  assert.deepEqual(sp.resource.type, { coding: [{ system: 'http://snomed.info/sct', code: '119297000', display: 'Blood specimen' }] });
  assert.equal(sp.resource.request[0].reference, sr.fullUrl);
  assert.equal(obs.resource.code.coding[0].code, '718-7');
  assert.deepEqual(obs.resource.valueQuantity, { value: 13.1, unit: 'g/dL', system: 'http://unitsofmeasure.org', code: 'g/dL' });
  assert.deepEqual(obs.resource.interpretation, [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation', code: 'N', display: 'Normal' }] }]);
  assert.deepEqual(obs.resource.performer, [{ reference: 'Practitioner/N10000009', display: 'dr. PK' }, { reference: `Organization/${ORG}` }]);
  assert.equal(obs.resource.specimen.reference, sp.fullUrl);
  assert.deepEqual(dr.resource.identifier, [{ system: `http://sys-ids.kemkes.go.id/diagnostic/${ORG}/lab`, use: 'official', value: 'LAB-20261104-0001-61' }]);
  assert.deepEqual(dr.resource.category, [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v2-0074', code: 'LAB', display: 'Laboratory' }] }]);
  assert.equal(dr.resource.result[0].reference, obs.fullUrl);
  assert.equal(dr.resource.basedOn[0].reference, sr.fullUrl);
  assert.equal(dr.resource.encounter.reference, 'Encounter/enc-1');
  assert.ok(b.warnings.some((w) => w.includes('Leukosit')));
  for (const d of allDatetimes(b.bundle)) assert.match(d, FHIR_UTC_RE, d);
});

test('RADIOLOGI: ServiceRequest dengan ACSN + Observation imaging + DiagnosticReport RAD', () => {
  const b = buildPenunjang(fixture(), ctx({ encounterId: 'enc-1' }), 'RADIOLOGI');
  const [sr, obs, dr] = b.bundle.entry;
  assert.deepEqual(b.bundle.entry.map((x) => x.resource.resourceType), ['ServiceRequest', 'Observation', 'DiagnosticReport']);
  assert.equal(sr.resource.priority, 'stat');
  assert.deepEqual(sr.resource.category, [{ coding: [{ system: 'http://snomed.info/sct', code: '363679005', display: 'Imaging' }] }]);
  assert.deepEqual(sr.resource.identifier[1], {
    use: 'usual',
    type: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v2-0203', code: 'ACSN' }] },
    system: `http://sys-ids.kemkes.go.id/acsn/${ORG}`,
    value: 'R2611040000062',
  });
  assert.ok(sr.resource.identifier[1].value.length <= 16, 'ACSN ≤ 16 karakter (VR SH)');
  assert.deepEqual(dr.resource.imagingStudy, [{ reference: 'ImagingStudy/img-77' }], 'DiagnosticReport menaut ImagingStudy yang sudah datang');
  assert.deepEqual(obs.resource.derivedFrom, [{ reference: 'ImagingStudy/img-77' }]);
  assert.equal(obs.resource.category[0].coding[0].code, 'imaging');
  assert.equal(obs.resource.valueString, 'Cor & pulmo normal\nKesan: Normal');
  assert.equal(dr.resource.identifier[0].system, `http://sys-ids.kemkes.go.id/diagnostic/${ORG}/rad`);
  assert.equal(dr.resource.category[0].coding[0].code, 'RAD');
  assert.equal(dr.resource.result[0].reference, obs.fullUrl);
  assert.equal(dr.resource.conclusion, 'Cor & pulmo normal\nKesan: Normal');
});

test('LAB tanpa Encounter terkirim → menunggu (prasyarat); layanan tanpa LOINC → prasyarat', () => {
  const b = buildPenunjang(fixture(), ctx(), 'LAB');
  assert.equal(b.bundle, null);
  assert.ok(b.missing[0].includes('Encounter'));
  const f = fixture();
  f.orders[0].items[0].loinc = null;
  assert.ok(buildPenunjang(f, ctx({ encounterId: 'e' }), 'LAB').missing[0].includes('LOINC'));
});

test('OBAT: MedicationRequest + MedicationDispense dengan Medication "contained" (KFA); obat tanpa KFA dilewati', () => {
  const b = buildObat(fixture(), ctx({ encounterId: 'enc-1' }));
  const res = b.bundle.entry.map((x) => x.resource);
  assert.deepEqual(res.map((r) => r.resourceType), ['MedicationRequest', 'MedicationDispense']);
  const [mr, md] = res;
  const med = mr.contained[0];
  assert.equal(med.resourceType, 'Medication');
  assert.equal(med.id, 'obat-91');
  assert.deepEqual(med.code, { coding: [{ system: 'http://sys-ids.kemkes.go.id/kfa', code: '93001019', display: 'Amlodipine 5 mg' }] });
  assert.deepEqual(med.form, { coding: [{ system: 'http://terminology.kemkes.go.id/CodeSystem/medication-form', code: 'BS066', display: 'Tablet' }] });
  assert.deepEqual(med.extension, [{
    url: 'https://fhir.kemkes.go.id/r4/StructureDefinition/MedicationType',
    valueCodeableConcept: { coding: [{ system: 'http://terminology.kemkes.go.id/CodeSystem/medication-type', code: 'NC', display: 'Non-compound' }] },
  }]);
  assert.deepEqual(mr.medicationReference, { reference: '#obat-91', display: 'Amlodipine 5 mg' });
  assert.deepEqual(mr.identifier, [
    { system: `http://sys-ids.kemkes.go.id/prescription/${ORG}`, use: 'official', value: 'RSP-20261104-0001' },
    { system: `http://sys-ids.kemkes.go.id/prescription-item/${ORG}`, use: 'official', value: 'RSP-20261104-0001-1' },
  ]);
  assert.equal(mr.intent, 'order');
  assert.deepEqual(mr.category, [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/medicationrequest-category', code: 'outpatient', display: 'Outpatient' }] }]);
  const dose = mr.dosageInstruction[0];
  assert.deepEqual(dose.timing, { repeat: { frequency: 1, period: 1, periodUnit: 'd' } });
  assert.deepEqual(dose.route, { coding: [{ system: 'http://www.whocc.no/atc', code: 'O', display: 'Oral' }] });
  assert.deepEqual(dose.doseAndRate[0].doseQuantity, { value: 1, unit: 'TAB', system: 'http://terminology.hl7.org/CodeSystem/v3-orderableDrugForm', code: 'TAB' });
  assert.deepEqual(mr.dispenseRequest, { quantity: { value: 30, unit: 'TAB', system: 'http://terminology.hl7.org/CodeSystem/v3-orderableDrugForm', code: 'TAB' }, performer: { reference: `Organization/${ORG}` } });
  assert.deepEqual(md.identifier, mr.identifier, 'MedicationDispense memakai identifier resep & item resep');
  assert.deepEqual(md.category, { coding: [{ system: 'http://terminology.hl7.org/fhir/CodeSystem/medicationdispense-category', code: 'outpatient', display: 'Outpatient' }] });
  assert.equal(md.authorizingPrescription[0].reference, b.bundle.entry[0].fullUrl);
  assert.deepEqual(md.performer, [{ actor: { reference: 'Practitioner/N10000020', display: 'apt. Fajar' } }]);
  assert.deepEqual(md.location, { reference: 'Location/loc-farmasi', display: 'Depo Farmasi RJ' });
  assert.equal(md.context.reference, 'Encounter/enc-1');
  assert.equal(md.whenHandedOver, '2026-11-04T02:20:00+00:00');
  assert.ok(b.warnings[0].includes('Vitamin X'));
});

test('OBAT racikan: satu Medication (SD) dengan bahan per KFA', () => {
  const f = fixture();
  f.reseps[0].items = [
    { id: 95, barang_nama: 'Paracetamol', kfa: '93000001', qty: 1, signa: '3x1 bungkus', racikan_grup: 'R1', racikan_nama: 'Puyer demam', racikan_jumlah: 10 },
    { id: 96, barang_nama: 'CTM', kfa: '93000002', qty: 1, signa: '3x1 bungkus', racikan_grup: 'R1', racikan_nama: 'Puyer demam', racikan_jumlah: 10 },
  ];
  const b = buildObat(f, ctx({ encounterId: 'enc-1' }));
  const med = b.bundle.entry[0].resource.contained[0];
  assert.deepEqual(med.code, { text: 'Puyer demam' });
  assert.equal(med.ingredient.length, 2);
  assert.deepEqual(med.ingredient[0], { itemCodeableConcept: { coding: [{ system: 'http://sys-ids.kemkes.go.id/kfa', code: '93000001', display: 'Paracetamol' }] }, isActive: true });
  assert.equal(med.extension[0].valueCodeableConcept.coding[0].code, 'SD');
  assert.equal(b.bundle.entry[0].resource.dispenseRequest.quantity.value, 10);
  assert.equal(b.bundle.entry[0].resource.dosageInstruction[0].timing.repeat.frequency, 3);
});

test('Helper obat: signa, rute ATC, bentuk sediaan', () => {
  assert.deepEqual(parseSigna('3x1'), { frekuensi: 3, dosis: 1 });
  assert.deepEqual(parseSigna('2 × 1/2 tab'), { frekuensi: 2, dosis: 0.5 });
  assert.equal(parseSigna('bila perlu'), null);
  assert.equal(ruteAtc('per oral').code, 'O');
  assert.equal(ruteAtc('IV').code, 'P');
  assert.equal(ruteAtc('supp').code, 'R');
  assert.equal(ruteAtc('topikal'), null);
  assert.equal(bentukSediaan('Kapsul').code, 'CAP');
  assert.equal(bentukSediaan('Botol'), null);
});

test('ALERGI: kategori wajib, kode KFA bila cocok obat; RESUME: tipe LOINC per jenis layanan & narrative di-escape', () => {
  // Sejak migrasi 650 sumbernya baris pasien_alergi terstruktur (data.alergi), bukan teks pasien.alergi.
  const barisAmox = { id: 9, kategori: 'OBAT', jenis: 'ALERGI', kode_sistem: 'KFA', kode: '93001234', kode_display: 'Amoxicillin 500 mg Kapsul', nama_zat: 'Amoxicillin', status_klinis: 'AKTIF', status_verifikasi: 'TERKONFIRMASI', created_at: '2026-01-05 10:00:00' };
  const fa = fixture();
  fa.alergi = [barisAmox];
  const a = buildAlergi(fa, ctx({ encounterId: 'enc-1' })).bundle.entry[0].resource;
  assert.deepEqual(a.category, ['medication']);
  assert.deepEqual(a.code, { coding: [{ system: 'http://sys-ids.kemkes.go.id/kfa', code: '93001234', display: 'Amoxicillin 500 mg Kapsul' }], text: 'Amoxicillin' });
  assert.deepEqual(a.identifier, [{ system: `http://sys-ids.kemkes.go.id/allergy/${ORG}`, use: 'official', value: 'A9' }]);
  assert.equal(a.verificationStatus.coding[0].code, 'confirmed');
  assert.equal(kategoriAlergi('udang'), 'food');
  assert.equal(kategoriAlergi('debu'), 'environment');
  const f = fixture();
  f.alergi = [];
  assert.equal(buildAlergi(f, ctx({ encounterId: 'e' })).bundle, null, 'tanpa baris alergi tidak dikirim');
  f.alergi = [{ ...barisAmox, kode: null, kode_sistem: null }];
  const tanpaKode = buildAlergi(f, ctx({ encounterId: 'e' }));
  assert.equal(tanpaKode.bundle, null, 'baris tanpa kode tidak dikirim');
  assert.match(tanpaKode.warnings[0], /belum berkode/);
  f.alergi = [{ ...barisAmox, status_verifikasi: 'SALAH_INPUT' }];
  assert.equal(buildAlergi(f, ctx({ encounterId: 'e' })).bundle, null, 'SALAH_INPUT yang belum terkirim tidak dikirim');

  const comp = buildResume(fixture(), ctx({ encounterId: 'enc-1' })).bundle.entry[0].resource;
  assert.deepEqual(comp.type, { coding: [{ system: 'http://loinc.org', code: '88645-7', display: 'Outpatient hospital Discharge summary' }] });
  assert.deepEqual(comp.category, [{ coding: [{ system: 'http://loinc.org', code: 'LP173421-1', display: 'Report' }] }]);
  assert.equal(comp.title, 'Resume Medis Rawat Jalan');
  assert.deepEqual(comp.section[0].code, { coding: [{ system: 'http://loinc.org', code: '10154-3', display: 'Chief complaint Narrative - Reported' }] });
  assert.ok(comp.section[0].text.div.includes('Kontrol &lt;HT&gt;'));
  assert.equal(comp.section[0].text.status, 'additional');
  f.kunjungan.jenis = 'RI';
  assert.equal(buildResume(f, ctx({ encounterId: 'e' })).bundle.entry[0].resource.type.coding[0].code, '34105-7');
  f.kunjungan.jenis = 'IGD';
  assert.equal(buildResume(f, ctx({ encounterId: 'e' })).bundle.entry[0].resource.type.coding[0].code, '97663-9');
});

test('Helper terminologi: jenis spesimen, kelas layanan, kode wilayah', () => {
  assert.equal(jenisSpesimen('Urinalisis').code, '122575003');
  assert.equal(jenisSpesimen('BTA sputum').code, '119334006');
  assert.deepEqual(kelasLayanan({ kode: 'KELAS1', nama: 'Kelas I', kode_bpjs: '1' }), { code: '1', display: 'Kelas 1' });
  assert.deepEqual(kelasLayanan({ kode: 'VIP', nama: 'VIP' }), { code: 'vip', display: 'Kelas VIP' });
  assert.deepEqual(kelasLayanan({ kode: 'VVIP', nama: 'VVIP' }), { code: 'vvip', display: 'Kelas VVIP' });
  assert.deepEqual(kelasLayanan({ kode: 'K3', nama: 'Kelas III' }), { code: '3', display: 'Kelas 3' });
  assert.equal(kelasLayanan({ kode: 'ICU', nama: 'ICU / Intensif' }), null);
  assert.deepEqual(administrativeCode('32.12.12.2013', { rt: '050', rw: '04' }).extension, [
    { url: 'province', valueCode: '32' }, { url: 'city', valueCode: '3212' }, { url: 'district', valueCode: '321212' }, { url: 'village', valueCode: '3212122013' },
    { url: 'rw', valueCode: '4' }, { url: 'rt', valueCode: '50' },
  ]);
  assert.equal(administrativeCode('32.12'), null);
});

test('parseResponseRef membaca location & resourceID', () => {
  assert.deepEqual(parseResponseRef({ response: { location: 'Encounter/abc-123/_history/1' } }), { type: 'Encounter', id: 'abc-123' });
  assert.deepEqual(parseResponseRef({ response: { resourceType: 'Condition', resourceID: 'c-9' } }), { type: 'Condition', id: 'c-9' });
  assert.equal(parseResponseRef({}), null);
});

test('SIRANAP (RS Online v3): payload string, PUT dengan id_t_tt, deteksi galat di respons 200', () => {
  const p = toSiranapPayload({ id_tt: 1, ruang: '', unit_nama: 'Melati', kelas_nama: 'Kelas I', jumlah_ruang: 2, jumlah: 6, terpakai: 4, prepare: 1, antrian: 0, id_t_tt: null });
  assert.deepEqual(p, { id_tt: '1', ruang: 'Melati Kelas I', jumlah_ruang: '2', jumlah: '6', terpakai: '4', terpakai_suspek: '0', terpakai_konfirmasi: '0', antrian: '0', prepare: '1', prepare_plan: '0', covid: 0 });
  assert.ok(!('id_t_tt' in p), 'POST pertama tanpa id_t_tt');
  assert.equal(toSiranapPayload({ id_tt: 2, ruang: 'ICU', jumlah: 1, terpakai: 0, id_t_tt: 77 }).id_t_tt, '77');
  assert.equal(cariIdTtt([{ id_t_tt: '9', id_tt: '1', ruang: 'melati kelas i' }], p), '9');
  assert.equal(cariIdTtt([{ id_t_tt: '9', id_tt: '3', ruang: 'Melati Kelas I' }], p), null);
  assert.deepEqual(bacaRespon({ fasyankes: [{ status: '200', message: 'Data berhasil diupdate' }] }), { pesan: 'Data berhasil diupdate', galat: false });
  assert.equal(bacaRespon({ fasyankes: [{ status: '200', message: 'Lengkapi parameter pada header' }] }).galat, true);
  const login = bacaRespon({ fasyankes: [{ status: '200', message: '{"status":"false","response":"Gagal Login"}' }] });
  assert.deepEqual(login, { pesan: 'Gagal Login', galat: true });
});

test('RL (SIRS 6.3): rumus indikator, periode, 25 kelompok umur, 10 besar per 3 karakter ICD', () => {
  // 10 TT, 30 hari, HP 240, keluar 40 pasien dengan total LD 200 hari; 4 mati (2 ≥ 48 jam).
  assert.deepEqual(indikatorRuang({ A: 10, t: 30, HP: 240, D: 40, LD: 200 }), { bor: 80, alos: 5, toi: 1.5, bto: 4 });
  assert.deepEqual(indikatorRuang({ A: 10, t: 30, HP: 240, D: 40, LD: 200, mati: 4, mati48: 2 }), { bor: 80, alos: 5, toi: 1.5, bto: 4, ndr: 50, gdr: 100 });
  assert.deepEqual(indikatorRuang({ A: 0, t: 30, HP: 0, D: 0, LD: 0 }), { bor: null, alos: null, toi: null, bto: null });
  assert.equal(periodeRL(2026, 2).hari, 28);
  assert.equal(periodeRL(2024, '').hari, 366);
  assert.equal(periodeRL(2026, 11).sampai, '2026-11-30');
  assert.equal(KELOMPOK_UMUR.length, 25);
  assert.deepEqual(KELOMPOK_UMUR.slice(0, 3).map((g) => g.label), ['< 1 jam', '1–23 jam', '1–7 hr']);
  const top = top10(
    [
      { kode: 'A09.0', nama: 'Gastroenteritis', jumlah_L: 3, jumlah_P: 2, total: 5, mati: 0 },
      { kode: 'A09.9', nama: 'Gastroenteritis NOS', jumlah_L: 1, jumlah_P: 1, total: 2, mati: 1, mati_L: 1 },
      { kode: 'R50.9', nama: 'Demam', jumlah_L: 9, jumlah_P: 9, total: 18, mati: 0 },
      { kode: 'O80.0', nama: 'Persalinan normal', jumlah_L: 0, jumlah_P: 9, total: 9, mati: 0 },
      { kode: 'I10', nama: 'Hipertensi', jumlah_L: 2, jumlah_P: 1, total: 3, mati: 0 },
    ],
    { by: 'total' },
  );
  assert.deepEqual(top.map((t) => [t.no, t.kode, t.total]), [[1, 'A09', 7], [2, 'I10', 3]], 'R & O80 dikecualikan, A09.x digabung');
  assert.equal(top[0].mati_L, 1);
  assert.deepEqual(top10([{ kode: 'I10', total: 3, mati: 0 }], { by: 'mati' }), [], 'RL 4.3 hanya diagnosis dengan kematian');
});

test('Semua waktu dalam bundle INTI/LAB/OBAT/RESUME berformat ISO 8601 dengan offset', () => {
  for (const b of [buildInti(fixture(), ctx()), buildPenunjang(fixture(), ctx({ encounterId: 'e' }), 'LAB'), buildObat(fixture(), ctx({ encounterId: 'e' })), buildResume(fixture(), ctx({ encounterId: 'e' }))]) {
    for (const d of allDatetimes(b.bundle)) assert.match(d, FHIR_DATETIME_RE, d);
  }
});
