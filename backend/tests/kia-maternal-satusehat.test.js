/**
 * Uji builder SATUSEHAT ANC & PNC (fungsi murni, tanpa DB) — modules/kia-maternal/satusehat-anc.js.
 *   node --test tests/kia-maternal-satusehat.test.js
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  episodeOfCare, observasiAnc, imunisasiTd, observasiPnc, identifierKunjunganAnc, identifierKunjunganPnc, interpretasiLila,
  SYS_ANC_KUNJUNGAN, SYS_PNC_KUNJUNGAN, SYS_ANC_KUSTOM,
} from '../src/modules/kia-maternal/satusehat-anc.js';

const patient = { reference: 'Patient/P001', display: 'SITI' };
const encounter = { reference: 'Encounter/E001' };
const performer = { reference: 'Practitioner/N001', display: 'Bidan Ani' };
const keh = { id: 12, gravida: 2, partus: 1, abortus: 0, hpht: '2026-03-01', hpl: '2026-12-06', tb_cm: 152, bb_sebelum_hamil: 50, status: 'AKTIF', kspr_skor: 2 };
const FHIR_DT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+00:00$/;
const cari = (res, code) => res.find((r) => r.code?.coding?.some((c) => c.code === code));

test('EpisodeOfCare ANC aktif & selesai; PNC', () => {
  const e = episodeOfCare({ kehamilan: keh, orgId: 'ORG1', patient });
  assert.equal(e.resourceType, 'EpisodeOfCare');
  assert.equal(e.status, 'active');
  assert.deepEqual(e.type[0].coding[0], { system: 'http://terminology.kemkes.go.id/CodeSystem/episodeofcare-type', code: 'ANC', display: 'Antenatal Care' });
  assert.deepEqual(e.identifier[0], { system: 'http://sys-ids.kemkes.go.id/episode-of-care/ORG1', value: 'ANC-12' });
  // SATUSEHAT menolak tanggal saja (RuleNumber 10404/10406) → dateTime 00:00 waktu RS.
  assert.match(e.period.start, /^2026-0(2-28|3-01)T\d{2}:\d{2}:\d{2}/);
  assert.ok(!e.period.end);
  // Kehamilan selesai tetapi belum pernah dikirim → tetap POST "active" (SATUSEHAT menolak membuat "finished").
  const baru = episodeOfCare({ kehamilan: { ...keh, hpht: null, status: 'SELESAI', tanggal_selesai: '2026-11-30' }, orgId: 'ORG1', patient });
  assert.equal(baru.status, 'active');
  assert.ok(!baru.id);
  // Penutupan = PUT dengan id lama → "finished", period.end & statusHistory 2 baris.
  const s = episodeOfCare({ kehamilan: { ...keh, hpht: null, status: 'SELESAI', tanggal_selesai: '2026-11-30' }, orgId: 'ORG1', patient, id: 'EOC-9' });
  assert.equal(s.id, 'EOC-9');
  assert.equal(s.status, 'finished');
  assert.match(s.period.start, /^2026-0(2-28|3-01)T/); // start dari HPL − 280 bila HPHT kosong
  assert.match(s.period.end, /^2026-11-(29|30)T/);
  assert.equal(s.statusHistory.length, 2);
  const p = episodeOfCare({ kehamilan: { ...keh, status: 'SELESAI', waktu_persalinan: '2026-11-30 03:00:00' }, jenis: 'PNC', orgId: 'ORG1', patient });
  assert.equal(p.type[0].coding[0].code, 'PNC');
  assert.match(p.period.start, /^2026-11-29T20:00:00/);
  assert.equal(p.status, 'active');
});

test('Encounter.identifier K1M/K1A/Kn & KF1–KF4', () => {
  assert.deepEqual(identifierKunjunganAnc(1, 1), { system: SYS_ANC_KUNJUNGAN, value: 'K1M' });
  assert.equal(identifierKunjunganAnc(1, 2).value, 'K1A');
  assert.equal(identifierKunjunganAnc(5, 3).value, 'K5');
  assert.deepEqual(identifierKunjunganPnc(3), { system: SYS_PNC_KUNJUNGAN, value: 'KF3' });
});

test('Observation ANC kunjungan pertama: G/P/A, HPHT, HPL, TB, BB pra-hamil + pemeriksaan', () => {
  const anc = {
    id: 5, tanggal: '2026-05-10', usia_kehamilan_minggu: 10, usia_kehamilan_hari: 0, trimester: 1, bb_kg: 52.5, td_sistolik: 110, td_diastolik: 70,
    lila_cm: 23.2, tfu_cm: null, djj: 150, presentasi: 'KEPALA', hb: 10.5, golongan_darah: 'O', hiv: 'NONREAKTIF', skrining_jiwa_skor: 4,
  };
  const { resources: r, warnings } = observasiAnc({ anc, kehamilan: keh, subject: patient, encounter, performer, pertama: true });
  assert.ok(r.every((o) => o.resourceType === 'Observation' && o.status === 'final' && FHIR_DT.test(o.effectiveDateTime) && o.subject.reference === 'Patient/P001' && o.encounter.reference === 'Encounter/E001'));
  assert.equal(cari(r, '11996-6').valueInteger, 2);
  assert.equal(cari(r, '11977-6').valueInteger, 1);
  assert.equal(cari(r, '69043-8').valueInteger, 0);
  assert.equal(cari(r, '8665-2').valueDateTime, '2026-02-28T17:00:00+00:00'); // 01-03-2026 00:00 WIB (dateTime wajib, RuleNumber 10429)
  assert.equal(cari(r, '11778-8').valueDateTime, '2026-12-05T17:00:00+00:00');
  assert.deepEqual(cari(r, '8302-2').valueQuantity, { value: 152, unit: 'cm', system: 'http://unitsofmeasure.org', code: 'cm' });
  assert.equal(cari(r, '56077-1').valueQuantity.value, 50);
  assert.deepEqual(cari(r, '18185-9').valueQuantity, { value: 10, unit: 'wk', system: 'http://unitsofmeasure.org', code: 'wk' });
  assert.equal(cari(r, '32418-6').valueInteger, 1);
  // Kode kustom anc-custom-codes ditolak sandbox SATUSEHAT → hanya kode LOINC yang dikirim.
  assert.equal(cari(r, '32418-6').code.coding.length, 1);
  assert.ok(!JSON.stringify(r).includes(SYS_ANC_KUSTOM));
  assert.equal(cari(r, '8480-6').category[0].coding[0].code, 'vital-signs');
  assert.equal(cari(r, '8462-4').valueQuantity.code, 'mm[Hg]');
  const lila = cari(r, '284473002');
  assert.equal(lila.code.coding[0].system, 'http://snomed.info/sct');
  assert.equal(lila.interpretation[0].coding[0].code, 'OI000035');
  assert.equal(cari(r, '55283-6').valueQuantity.code, '{beats}/min');
  assert.equal(cari(r, '72155-5').valueCodeableConcept.coding[0].code, '1209182005');
  assert.equal(cari(r, '718-7').valueQuantity.unit, 'g/dL');
  assert.equal(cari(r, '883-9').valueCodeableConcept.coding[0].code, 'LA19708-9');
  assert.equal(cari(r, '11881-0'), undefined); // TFU kosong → tidak dikirim
  assert.deepEqual(r.find((o) => o.code.coding[0].code === '8480-6').performer, [performer]);
  assert.ok(warnings.some((w) => /hiv/.test(w)));
  assert.ok(warnings.some((w) => /KSPR/.test(w)));
  // Kunjungan berikutnya: tanpa G/P/A & HPHT.
  const kedua = observasiAnc({ anc: { ...anc, id: 6 }, kehamilan: keh, subject: patient, encounter }).resources;
  assert.equal(cari(kedua, '11996-6'), undefined);
  assert.equal(cari(kedua, '8665-2'), undefined);
});

test('Interpretasi LiLA (KEK < 23, risiko 23–<23,5, normal ≥ 23,5)', () => {
  assert.equal(interpretasiLila(22.9).coding[0].code, 'OI000018');
  assert.equal(interpretasiLila(23).coding[0].code, 'OI000035');
  assert.equal(interpretasiLila(23.5).coding[0].code, 'N');
  assert.equal(interpretasiLila(null), null);
});

test('Immunization Td: dosis diberikan, status skrining (recall), T0 not-done', () => {
  const kfa = { code: '93023091', display: 'Td' };
  // Tanpa kode KFA produk (93…) dari master vaksin → tidak dikirim (SATUSEHAT RuleNumber 10103).
  assert.equal(imunisasiTd({ anc: { id: 3, tanggal: '2026-05-10', td_diberikan: 'T3' }, patient, encounter }), null);
  const beri = imunisasiTd({ anc: { id: 3, tanggal: '2026-05-10', status_td: 'T2', td_diberikan: 'T3' }, patient, encounter, performer, orgId: 'ORG1', kfa });
  assert.equal(beri.status, 'completed');
  assert.deepEqual(beri.vaccineCode.coding[0], { system: 'http://sys-ids.kemkes.go.id/kfa', code: '93023091', display: 'Td' });
  assert.deepEqual(beri.protocolApplied, [{ doseNumberPositiveInt: 3 }]);
  assert.equal(beri.primarySource, true);
  assert.equal(beri.reasonCode[0].coding[0].code, 'IM-WUS');
  assert.deepEqual(beri.performer[0].actor, performer);
  assert.equal(beri.identifier[0].value, 'ANC-TD-3');
  const ingat = imunisasiTd({ anc: { id: 4, tanggal: '2026-05-10', status_td: 'T5' }, patient, encounter, kfa });
  assert.equal(ingat.primarySource, false);
  assert.equal(ingat.reportOrigin.coding[0].code, 'recall');
  assert.equal(ingat.protocolApplied[0].doseNumberPositiveInt, 5);
  const t0 = imunisasiTd({ anc: { id: 5, tanggal: '2026-05-10', status_td: 'T0' }, patient, encounter, kfa });
  assert.equal(t0.status, 'not-done');
  assert.equal(t0.occurrenceDateTime, undefined);
  assert.ok(t0.occurrenceString);
  assert.equal(imunisasiTd({ anc: { tanggal: '2026-05-10' }, patient, encounter }), null);
});

test('Observation & Condition PNC', () => {
  const { resources: r, warnings } = observasiPnc({
    nifas: { waktu: '2026-12-03 09:00:00', td_sistolik: 120, td_diastolik: 80, nadi: 88, suhu: 36.8, perdarahan: 1, perdarahan_ml: 150, lokia: 'RUBRA', lokia_berbau: 0, laktasi: 'ASI_LANCAR', epds_skor: 5 },
    subject: patient,
    encounter,
    performer,
  });
  assert.equal(cari(r, '8867-4').valueQuantity.code, '/min');
  assert.deepEqual(cari(r, '8310-5').valueQuantity, { value: 36.8, unit: 'C', system: 'http://unitsofmeasure.org', code: 'Cel' });
  assert.equal(cari(r, '81661-1').valueQuantity.value, 150);
  assert.equal(cari(r, '249214003').valueCodeableConcept.coding[0].code, '278072004');
  assert.equal(cari(r, '249215002').valueBoolean, false);
  const kond = r.find((x) => x.resourceType === 'Condition');
  assert.equal(kond.code.coding[0].code, '289530006');
  assert.ok(FHIR_DT.test(kond.onsetDateTime));
  assert.equal(warnings.length, 2); // ASI & EPDS belum dipetakan
  const lain = observasiPnc({ nifas: { waktu: '2026-12-03 09:00:00', lokia: 'SANGUINOLENTA' }, subject: patient, encounter });
  assert.equal(cari(lain.resources, '249214003'), undefined);
  assert.ok(lain.warnings[0].includes('sanguinolenta'));
});
