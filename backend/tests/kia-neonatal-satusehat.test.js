/**
 * Uji builder SATUSEHAT bayi baru lahir (modules/kia-neonatal/satusehat-bbl.js) — fungsi murni, tanpa DB.
 *   node --test tests/kia-neonatal-satusehat.test.js
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBbl, procedureVitK, specimenShk, srShk } from '../src/modules/kia-neonatal/satusehat-bbl.js';
import { FHIR_UTC_RE } from '../src/modules/satusehat/fhir.util.js';

const pasien = { ihs: 'P000111', nama: 'BY NY UJI' };
const ctx = { orgId: 'ORG1', encounterId: 'ENC1' };
const shk = { id: 11, jenis: 'SHK', status: 'HASIL_ADA', percobaan_ke: 1, waktu_pengambilan: '2026-11-03 09:00:00', waktu_kirim: '2026-11-03 15:00:00', waktu_hasil: '2026-11-08 10:00:00', no_spesimen: 'KS-0001', lab_tujuan: 'Lab Jejaring SHK', hasil: 'NORMAL', nilai: '4.20', petugas_ihs: 'N1', petugas_nama: 'Bidan Uji', created_at: '2026-11-03 09:05:00' };

test('buildBbl: prasyarat IHS pasien, Organization & Encounter', () => {
  const r = buildBbl({ pasien: { ihs: null, nama: 'X' }, skrining: [shk] }, { orgId: null, encounterId: null });
  assert.equal(r.bundle, null);
  assert.equal(r.missing.length, 3);
  assert.deepEqual(buildBbl({ pasien, skrining: [], kn: [] }, ctx), { bundle: null, meta: [], warnings: [], missing: [] });
});

test('SHK: ServiceRequest LOINC 29575-8 + Specimen DBS + Observation TSH', () => {
  const r = buildBbl({ pasien, skrining: [shk, { id: 12, jenis: 'G6PD', status: 'HASIL_ADA', waktu_pengambilan: '2026-11-03 09:00:00' }] }, ctx);
  assert.deepEqual(r.missing, []);
  const res = r.bundle.entry.map((e) => e.resource);
  const sr = res.find((x) => x.resourceType === 'ServiceRequest');
  const sp = res.find((x) => x.resourceType === 'Specimen');
  const ob = res.find((x) => x.resourceType === 'Observation');
  assert.equal(sr.code.coding[0].code, '29575-8');
  assert.equal(sr.code.coding[0].system, 'http://loinc.org');
  assert.equal(sr.intent, 'original-order');
  assert.equal(sr.status, 'completed');
  assert.equal(sr.identifier[0].system, 'http://sys-ids.kemkes.go.id/servicerequest/ORG1');
  assert.equal(sr.encounter.reference, 'Encounter/ENC1');
  assert.match(sr.occurrenceDateTime, FHIR_UTC_RE);
  assert.equal(sp.type.coding[0].code, '440500007');
  assert.equal(sp.identifier[0].value, 'KS-0001');
  assert.equal(sp.request[0].reference, r.bundle.entry.find((e) => e.resource === sr).fullUrl);
  assert.equal(sp.collection.collector.reference, 'Practitioner/N1');
  assert.match(sp.note[0].text, /Dikirim/);
  assert.equal(ob.code.coding[0].code, '29575-8');
  assert.equal(ob.valueQuantity.code, 'm[IU]/L');
  assert.equal(ob.valueQuantity.value, 4.2);
  assert.equal(ob.interpretation[0].coding[0].code, 'N');
  assert.equal(ob.specimen.reference, r.bundle.entry.find((e) => e.resource === sp).fullUrl);
  assert.ok(r.warnings.some((w) => /G6PD/.test(w)));
  // idempoten: SR sudah terkirim → tidak dikirim ulang, Specimen merujuk ID lama
  const sent = new Set(['kia_bbl_shk:11:ServiceRequest']);
  const r2 = buildBbl({ pasien, skrining: [shk] }, { ...ctx, sent, sentIds: new Map([['kia_bbl_shk:11:ServiceRequest', 'SR-9']]) });
  assert.ok(!r2.bundle.entry.some((e) => e.resource.resourceType === 'ServiceRequest'));
  assert.equal(r2.bundle.entry.find((e) => e.resource.resourceType === 'Specimen').resource.request[0].reference, 'ServiceRequest/SR-9');
});

test('Specimen: ekstensi transportedTime hanya bila URL diberikan; SR performer lab', () => {
  const subject = { reference: 'Patient/P' };
  const sp = specimenShk(shk, { orgId: 'ORG1', subject, srRef: { reference: 'urn:uuid:x' }, extTransportedTime: 'https://contoh/ext' });
  assert.equal(sp.extension[0].url, 'https://contoh/ext');
  assert.match(sp.extension[0].valueDateTime, FHIR_UTC_RE);
  assert.equal(sp.note, undefined);
  const sr = srShk({ ...shk, status: 'DIKIRIM', petugas_ihs: null }, { orgId: 'ORG1', subject, encounter: { reference: 'Encounter/E' }, labOrgId: 'LAB9' });
  assert.equal(sr.status, 'active');
  assert.equal(sr.performer[0].reference, 'Organization/LAB9');
  assert.equal(sr.requester.reference, 'Organization/ORG1');
});

test('Procedure vitamin K SNOMED 448883004 (completed / not-done)', () => {
  const p = procedureVitK({ vitk_status: 'YA', vitk_waktu: '2026-11-01 09:00:00', vitk_dosis_mg: '1.00', vitk_rute: 'IM', vitk_petugas_ihs: 'N2', vitk_petugas_nama: 'Bidan' }, { subject: {}, encounter: {} });
  assert.equal(p.code.coding[0].code, '448883004');
  assert.equal(p.status, 'completed');
  assert.match(p.performedDateTime, FHIR_UTC_RE);
  assert.equal(p.note[0].text, '1 mg intramuskular');
  const n = procedureVitK({ vitk_status: 'TIDAK', vitk_alasan_tidak: 'Orang tua menolak' }, { subject: {}, encounter: {} });
  assert.equal(n.status, 'not-done');
  assert.equal(n.statusReason.text, 'Orang tua menolak');
  assert.equal(n.performedDateTime, undefined);
});

test('KN: Observation TTV/antropometri pada Encounter kunjungan', () => {
  const r = buildBbl({ pasien, esensial: null, kn: [{ id: 5, kn_ke: 2, waktu: '2026-11-05 10:00:00', bb_gram: 3050, pb_cm: '49.5', lk_cm: null, suhu_c: '36.8', nadi: 140, napas: 48, petugas_ihs: 'N3', petugas_nama: 'dr. Uji' }] }, ctx);
  const ob = r.bundle.entry.map((e) => e.resource);
  assert.equal(ob.length, 5);
  const bb = ob.find((o) => o.code.coding[0].code === '29463-7');
  assert.deepEqual(bb.valueQuantity, { value: 3050, unit: 'g', system: 'http://unitsofmeasure.org', code: 'g' });
  assert.equal(bb.encounter.reference, 'Encounter/ENC1');
  assert.equal(ob.find((o) => o.code.coding[0].code === '8310-5').valueQuantity.code, 'Cel');
  assert.match(bb.note[0].text, /KN2/);
  assert.equal(r.meta.length, 5);
});
