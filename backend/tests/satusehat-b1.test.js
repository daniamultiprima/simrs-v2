/**
 * Uji FUNGSI MURNI paket B1 SATUSEHAT/HL7 (tanpa database & jaringan):
 *   N1-04 ACSN & ServiceRequest radiologi ber-ACSN, ringkasan ImagingStudy, jadwal cek
 *   N1-05 kepatuhan 5 modul (status, alasan kekurangan, alarm)
 *   N2-09 fase KLINIS_LANJUT (FamilyMemberHistory, MedicationStatement, MedicationAdministration,
 *         Observation fisik/fungsional, ClinicalImpression, Goal, RiskAssessment, pemulangan)
 *   N2-13 klasifikasi identitas pasien tanpa NIK
 *   N2-37 HL7 ADT keluar (A01/A04/A08/A03/A40)
 *   N2-39 ringkasan QIDO-RS (DICOMweb)
 *   node --test tests/satusehat-b1.test.js
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acsnValid, buatAcsn, buildSrRadiologi, jedaCekMenit, pathCariImagingStudy, prasyaratSrRadiologi, ringkasImagingStudy } from '../src/modules/satusehat/builders/imaging.js';
import { buildKlinisLanjut, dosisQuantity, ruteAtcTeks } from '../src/modules/satusehat/builders/klinis-lanjut.js';
import { klasifikasiIdentitas } from '../src/modules/satusehat/builders/identitas.js';
import { statusModul, susunAlarm, susunKekurangan, alasanAntrian } from '../src/modules/satusehat/kepatuhan.js';
import { PHASES, PHASE_ORDER, buildInti } from '../src/modules/satusehat/bundle.builder.js';
import { FHIR_UTC_RE } from '../src/modules/satusehat/fhir.util.js';
import * as H from '../src/modules/hl7/hl7.js';
import { ringkasInstance, ringkasSeri, ringkasStudi, uidValid } from '../src/modules/penunjang/dicomweb.js';

const ORG = '10000004';

// =============================================================================
// N1-04 — ACSN & ServiceRequest radiologi
// =============================================================================
test('ACSN: deterministik, ≤ 16 karakter (VR SH), unik per ID item, tolak input salah', () => {
  assert.equal(buatAcsn(123, '2026-11-17'), 'R2611170000123');
  assert.equal(buatAcsn(999_999_999, '2026-01-05'), 'R260105999999999');
  assert.equal(buatAcsn(999_999_999, '2026-01-05').length, 16);
  const besar = buatAcsn(1_000_000_000, '2026-01-05');
  assert.ok(besar.startsWith('X260105') && besar.length <= 16, besar);
  assert.notEqual(buatAcsn(1, '2026-11-17'), buatAcsn(2, '2026-11-17'));
  for (const a of [buatAcsn(1, '2026-11-17'), besar]) assert.ok(acsnValid(a));
  assert.equal(acsnValid('RAD-20261104-0001-62'), false, 'nomor sementara lama (20 karakter) tidak valid');
  assert.equal(acsnValid('AB\\C'), false, 'backslash dilarang (escape HL7/DICOM)');
  assert.equal(acsnValid('A B'), false);
  assert.throws(() => buatAcsn(0, '2026-11-17'));
  assert.throws(() => buatAcsn(5, 'kemarin'));
});

const dImaging = () => ({
  pasien: { ihs: 'P02478375538', nama: 'BUDI SANTOSO' },
  dpjp: { ihs: 'N10000001', nama: 'dr. Andi' },
  order: { no_order: 'RAD-20261117-0001', prioritas: 'CITO', waktu_order: '2026-11-17 08:30:00', diagnosa_klinis: 'Suspek pneumonia', dokter: { ihs: 'N10000002', nama: 'dr. Budi' } },
  item: { id: 62, acsn: 'R2611170000062', loinc: '24648-8', layanan_nama: 'Foto Thorax PA' },
});

test('ServiceRequest radiologi (Playbook RI Tabel 12): identifier servicerequest + ACSN v2-0203, Imaging 363679005, waktu UTC', () => {
  const sr = buildSrRadiologi(dImaging(), { orgId: ORG, encounterId: 'enc-1' });
  assert.equal(sr.resourceType, 'ServiceRequest');
  assert.deepEqual(sr.identifier[0], { system: `http://sys-ids.kemkes.go.id/servicerequest/${ORG}`, value: 'RAD-20261117-0001-62' });
  assert.deepEqual(sr.identifier[1], {
    use: 'usual',
    type: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v2-0203', code: 'ACSN' }] },
    system: `http://sys-ids.kemkes.go.id/acsn/${ORG}`,
    value: 'R2611170000062',
  });
  assert.equal(sr.status, 'active');
  assert.equal(sr.intent, 'original-order');
  assert.equal(sr.priority, 'stat');
  assert.deepEqual(sr.category[0].coding[0], { system: 'http://snomed.info/sct', code: '363679005', display: 'Imaging' });
  assert.equal(sr.code.coding[0].system, 'http://loinc.org');
  assert.equal(sr.encounter.reference, 'Encounter/enc-1');
  assert.equal(sr.requester.reference, 'Practitioner/N10000002', 'dokter pengirim diutamakan');
  assert.match(sr.occurrenceDateTime, FHIR_UTC_RE);
  assert.equal(sr.occurrenceDateTime, '2026-11-17T01:30:00+00:00');
  assert.equal(buildSrRadiologi(dImaging(), { orgId: ORG, encounterId: 'enc-1' }, { status: 'revoked' }).status, 'revoked');
  assert.ok(!JSON.stringify(sr).includes('null'), 'tanpa nilai null');
});

test('Prasyarat ServiceRequest: IHS pasien (alasan spesifik), LOINC, Encounter, requester ber-IHS', () => {
  assert.deepEqual(prasyaratSrRadiologi(dImaging(), { orgId: ORG, encounterId: 'enc-1' }), []);
  const d = dImaging();
  d.pasien = { ihs: null, nama: 'X', alasan_tanpa_ihs: 'Pasien WNA tanpa NIK: …' };
  d.item.loinc = null;
  d.order.dokter = { ihs: null };
  d.dpjp = { ihs: null };
  const m = prasyaratSrRadiologi(d, { orgId: ORG });
  assert.ok(m.includes('Pasien WNA tanpa NIK: …'));
  assert.ok(m.some((x) => /LOINC/.test(x)));
  assert.ok(m.some((x) => /Encounter/.test(x)));
  assert.ok(m.some((x) => /requester/.test(x)));
  const tanpaAcsn = dImaging();
  tanpaAcsn.item.acsn = 'RAD-20261104-0001-62';
  assert.ok(prasyaratSrRadiologi(tanpaAcsn, { orgId: ORG, encounterId: 'e' }).some((x) => /ACSN/.test(x)));
});

test('Pencarian & ringkasan ImagingStudy per ACSN; jadwal cek berhenti setelah 14 hari', () => {
  assert.equal(pathCariImagingStudy(ORG, 'R2611170000062'), `/ImagingStudy?identifier=${encodeURIComponent(`http://sys-ids.kemkes.go.id/acsn/${ORG}|R2611170000062`)}`);
  assert.equal(ringkasImagingStudy({ resourceType: 'Bundle', entry: [] }), null);
  assert.equal(ringkasImagingStudy({ entry: [{ resource: { resourceType: 'OperationOutcome' } }] }), null);
  const r = ringkasImagingStudy({
    entry: [{ resource: { resourceType: 'ImagingStudy', id: 'img-1', started: '2026-11-17T01:40:00+00:00', numberOfSeries: 2, modality: [{ code: 'CR' }], series: [{ modality: { code: 'CR' }, numberOfInstances: 1 }, { modality: { code: 'DX' }, numberOfInstances: 2 }] } }],
  });
  assert.deepEqual(r, { id: 'img-1', started: '2026-11-17T01:40:00+00:00', modalitas: ['CR', 'DX'], jumlah_series: 2, jumlah_instance: 3 });
  assert.equal(jedaCekMenit(0, 0), 15);
  assert.equal(jedaCekMenit(1, 20), 30);
  assert.equal(jedaCekMenit(10, 600), 360);
  assert.equal(jedaCekMenit(3, 14 * 24 * 60 + 1), null);
});

test('Fase RADIOLOGI hanya memakai ACSN asli (tanpa nomor sementara) dan fase KLINIS_LANJUT terdaftar', () => {
  assert.ok(PHASE_ORDER.includes('KLINIS_LANJUT'));
  assert.ok(PHASE_ORDER.indexOf('KLINIS_LANJUT') > PHASE_ORDER.indexOf('OBAT'), 'MedicationAdministration merujuk MedicationRequest yang terkirim');
  const data = {
    kunjungan: { id: 1, jenis: 'RJ', no_registrasi: 'RJ-1', status: 'SELESAI', waktu_daftar: '2026-11-17 08:00:00', waktu_selesai: '2026-11-17 10:00:00' },
    pasien: { ihs: 'P1', nama: 'A' },
    dokter: { ihs: 'N1', nama: 'dr' },
    orders: [{ id: 5, no_order: 'RAD-1', jenis: 'RADIOLOGI', prioritas: 'RUTIN', waktu_order: '2026-11-17 08:30:00', dokter: { ihs: 'N1' }, validator: { ihs: 'N2' }, items: [{ id: 9, layanan_nama: 'Thorax', loinc: '24648-8', hasil_teks: 'Normal', hasil: [] }] }],
  };
  const b = PHASES.RADIOLOGI(data, { orgId: ORG, encounterId: 'enc' });
  const sr = b.bundle.entry[0].resource;
  assert.equal(sr.identifier.length, 1, 'item tanpa ACSN tidak diberi ACSN sementara');
  assert.ok(b.warnings.some((w) => /tanpa ACSN/.test(w)));
});

// =============================================================================
// N2-13 — identitas
// =============================================================================
test('Klasifikasi identitas: IHS, NIK, bayi (NIK ibu), WNA (paspor/kewarganegaraan), tanpa identitas', () => {
  assert.equal(klasifikasiIdentitas({ ihs_number: 'P1' }).kategori, 'IHS');
  assert.equal(klasifikasiIdentitas({ nik: '3171012301900001' }).kategori, 'NIK');
  assert.deepEqual(
    [klasifikasiIdentitas({ umur_hari: 10, ada_nik_ibu: 1 }).kategori, klasifikasiIdentitas({ umur_hari: 10, ada_nik_ibu: 1 }).otomatis],
    ['BAYI', true],
  );
  assert.equal(klasifikasiIdentitas({ umur_hari: 10, ada_nik_ibu: 0 }).otomatis, false);
  const wna = klasifikasiIdentitas({ kewarganegaraan: 'Malaysia', umur_hari: 9000 });
  assert.equal(wna.kategori, 'WNA');
  assert.equal(wna.otomatis, false);
  assert.match(wna.alasan, /DITAHAN/);
  assert.equal(klasifikasiIdentitas({ kewarganegaraan: 'Indonesia', jenis_identitas_lain: 'PASPOR', umur_hari: 9000 }).kategori, 'WNA');
  assert.equal(klasifikasiIdentitas({ kewarganegaraan: 'WNI', umur_hari: 9000 }).kategori, 'TANPA_IDENTITAS');
  assert.equal(klasifikasiIdentitas({ kewarganegaraan: 'Indonesia', nik: '123', umur_hari: 9000 }).kategori, 'TANPA_IDENTITAS', 'NIK tidak 16 digit dianggap tanpa NIK');
});

test('Prasyarat fase INTI memakai alasan identitas spesifik (bukan pesan "sinkronkan dari NIK")', () => {
  const b = buildInti(
    { kunjungan: { id: 1, jenis: 'RJ', status: 'SELESAI', waktu_selesai: '2026-11-17 10:00:00' }, pasien: { ihs: null, nama: 'MR X', alasan_tanpa_ihs: 'Pasien tanpa NIK/identitas …' }, dokter: { ihs: 'N1' }, location: { id: 'L1' }, diagnosa: [{ id: 1, kode: 'A09', nama: 'Diare', tipe: 'PRIMER' }] },
    { orgId: ORG },
  );
  assert.equal(b.bundle, null);
  assert.ok(b.missing.includes('Pasien tanpa NIK/identitas …'));
});

// =============================================================================
// N1-05 — kepatuhan
// =============================================================================
test('Kepatuhan: status modul, alasan per modul, alarm ambang', () => {
  const r = { enc_ok: 0, n_diag: 2, n_diag_ok: 1, n_obat: 3, n_obat_ok: 1, n_lab: 0, n_lab_ok: 0, n_rad: 1, n_rad_ok: 0 };
  const st = statusModul(r);
  assert.deepEqual(st.SPECIMEN, { wajib: false, ok: false });
  assert.deepEqual(st.MEDICATION, { wajib: true, ok: false });
  const k = susunKekurangan(r, {
    antrian: { INTI: { status: 'GAGAL', prasyarat: ['DPJP belum memiliki IHS'] }, OBAT: { status: 'TERKIRIM' } },
    alasanIdentitas: null,
    obatTanpaKfa: 2,
    layananTanpaLoinc: { lab: [], rad: [] },
    imaging: [{ layanan_nama: 'Thorax', acsn: 'R1', sr_status: 'TERKIRIM', mwl_status: 'TERKIRIM', is_status: 'MENUNGGU', jumlah_cek: 3, cek_berikut_at: '2026-11-17 12:00:00' }],
  });
  assert.deepEqual(k.map((x) => x.modul), ['ENCOUNTER', 'CONDITION', 'MEDICATION', 'IMAGINGSTUDY']);
  assert.ok(k[0].alasan.some((a) => /DPJP belum memiliki IHS/.test(a)));
  assert.ok(k[1].alasan.some((a) => /1 dari 2 diagnosis/.test(a)));
  assert.ok(k[2].alasan.some((a) => /2 obat belum punya kode KFA/.test(a)));
  assert.ok(k[3].alasan.some((a) => /menunggu ImagingStudy/.test(a)));
  const habis = susunKekurangan({ ...r, n_rad: 1 }, { antrian: {}, imaging: [{ layanan_nama: 'T', acsn: 'R1', sr_status: 'TERKIRIM', is_status: 'MENUNGGU', jumlah_cek: 30, cek_berikut_at: null }] });
  assert.ok(habis.find((x) => x.modul === 'IMAGINGSTUDY').alasan.some((a) => /tidak datang setelah 14 hari/.test(a)));
  assert.match(alasanAntrian(null), /Belum diantrekan/);
  assert.match(alasanAntrian({ status: 'PENDING', attempts: 2, last_error: 'timeout' }), /percobaan 2.*timeout/);

  const alarm = susunAlarm({
    integrasiAktif: true,
    ringkasan: [{ modul: 'ENCOUNTER', wajib: 100, terpenuhi: 70, persen: 70 }, { modul: 'CONDITION', wajib: 100, terpenuhi: 90, persen: 90 }, { modul: 'SPECIMEN', wajib: 0, terpenuhi: 0, persen: null }, { modul: 'MEDICATION', wajib: 10, terpenuhi: 10, persen: 100 }],
    encounterTerlambat: 3,
    imagingTerlambat: 0,
    antreanGagal: 1,
    tanpaNik: 2,
  });
  assert.deepEqual(alarm.map((a) => `${a.tingkat}:${a.kode}`), ['KRITIS:MODUL_ENCOUNTER', 'PERINGATAN:MODUL_CONDITION', 'PERINGATAN:ENCOUNTER_TERLAMBAT', 'PERINGATAN:ANTREAN_GAGAL', 'INFO:PASIEN_TANPA_NIK']);
  assert.equal(susunAlarm({ integrasiAktif: false, ringkasan: [] })[0].kode, 'INTEGRASI_NONAKTIF');
});

// =============================================================================
// N2-09 — fase KLINIS_LANJUT
// =============================================================================
function fxLanjut() {
  return {
    kunjungan: { id: 7, jenis: 'RI', no_registrasi: 'RI-20261110-0001', status: 'SELESAI', waktu_daftar: '2026-11-10 08:00:00', waktu_selesai: '2026-11-17 10:00:00' },
    pasien: { id: 3, ihs: 'P02478375538', nama: 'BUDI SANTOSO' },
    dokter: { id: 2, ihs: 'N10000001', nama: 'dr. Andi' },
    diagnosa: [{ id: 30, kode: 'J18.9', nama: 'Pneumonia', tipe: 'PRIMER' }],
    klinisLanjut: {
      riwayatKeluarga: [{ id: 101, sistem: 'SNOMED', kode: '160303001', display: 'Family history of diabetes mellitus', teks: 'Ayah DM', waktu: '2026-11-10 09:00:00', nakes: { ihs: 'N10000001' } }],
      tujuan: [{ id: 102, sistem: 'SNOMED', kode: '22803001', display: 'Normal respiratory function', teks: 'Sesak hilang', waktu: '2026-11-10 09:05:00', nakes: { ihs: null } }],
      risiko: [
        { id: 103, sistem: 'SNOMED', kode: '443749004', display: 'Assessment of risk of venous thromboembolism', luaran_kode: '429098002', luaran_display: 'Thromboembolism of vein', kualitatif: 'moderate', teks: 'Padua 4', waktu: '2026-11-10 09:10:00', nakes: { ihs: 'N10000001' } },
        { id: 104, sistem: 'SNOMED', kode: '414191008', display: 'Fall risk assessment', kualitatif: null, waktu: '2026-11-10 09:10:00', nakes: {} },
      ],
      obatRumah: [
        { id: 201, nama_obat: 'Metformin 500', kfa: '93001019', barang_nama: 'Metformin 500 mg Tablet', dosis: '500 mg', frekuensi: '2x sehari', rute: 'oral', keputusan: 'LANJUT', waktu: '2026-11-10 08:30:00' },
        { id: 202, nama_obat: 'Jamu', kfa: null, keputusan: 'HENTI', waktu: '2026-11-10 08:30:00' },
      ],
      pemberian: [
        { id: 301, resep_item_id: 401, kfa: '93001019', barang_nama: 'Metformin 500 mg Tablet', bentuk: 'Tablet', dosis: '1 tablet', rute: 'oral', waktu_beri: '2026-11-11 06:00:00', petugas: { ihs: 'N20000001', nama: 'Ns. Dewi' } },
        { id: 302, resep_item_id: null, kfa: '93000123', barang_nama: 'Ceftriaxone 1 g Injeksi', bentuk: 'Serbuk injeksi', dosis: '1 g', rute: 'IV', waktu_beri: '2026-11-11 08:00:00', petugas: { ihs: null } },
        { id: 303, kfa: null, barang_nama: 'Obat lokal', dosis: '1', waktu_beri: '2026-11-11 09:00:00', petugas: {} },
      ],
      asesmenMedis: { id: 501, waktu: '2026-11-10 08:20:00', penulis: { ihs: 'N10000001' }, data: { rps: 'Sesak 3 hari, demam.', thorax: 'Ronki basah kanan', abdomen: 'Supel', kepala_leher: 'DBN', kesadaran: 'Compos mentis' } },
      asesmenKeperawatan: { id: 502, waktu: '2026-11-10 08:25:00', penulis: { ihs: 'N20000001' }, data: { status_psikologis: ['Cemas', 'Kecenderungan bunuh diri', 'TidakAda'] } },
      rencanaPulang: { id: 503, waktu: '2026-11-10 10:00:00', penulis: { ihs: 'N20000001' }, data: { umur_65: 'Ya', keterbatasan_mobilitas: 'Tidak', perawatan_lanjutan: 'Ya', bantuan_adl: 'Tidak', estimasi_pulang: '2026-11-17', transportasi: 'Ambulans', edukasi: ['Obat', 'Diet'] } },
      mpp: { id: 601, rencana: 'Koordinasi home care', estimasi_pulang: '2026-11-17', rencana_pulang: ['Perawatan di rumah / home care'], waktu: '2026-11-12 10:00:00', penulis: { ihs: null } },
    },
  };
}
const ctxL = (x = {}) => ({ orgId: ORG, encounterId: 'enc-9', sent: new Set(['diagnosa:30:Condition', 'resep_item:401:MedicationRequest']), sentIds: new Map([['diagnosa:30:Condition', 'cond-1'], ['resep_item:401:MedicationRequest', 'mr-1']]), ...x });

test('KLINIS_LANJUT: resource & kode Playbook RI v6.0 dari data RME yang terkode', () => {
  const b = buildKlinisLanjut(fxLanjut(), ctxL());
  assert.deepEqual(b.missing, []);
  const res = b.bundle.entry.map((e) => e.resource);
  const by = (t) => res.filter((r) => r.resourceType === t);
  // FamilyMemberHistory
  const fmh = by('FamilyMemberHistory')[0];
  assert.deepEqual(fmh.relationship.coding[0], { system: 'http://terminology.hl7.org/CodeSystem/v3-RoleCode', code: 'FAMMEMB', display: 'family member' });
  assert.equal(fmh.condition[0].code.coding[0].code, '160303001');
  assert.equal(fmh.patient.reference, 'Patient/P02478375538');
  assert.equal(fmh.identifier[0].system, `http://sys-ids.kemkes.go.id/familymemberhistory/${ORG}`);
  // MedicationStatement — hanya obat ber-KFA
  const ms = by('MedicationStatement');
  assert.equal(ms.length, 1);
  assert.equal(ms[0].medicationCodeableConcept.coding[0].system, 'http://sys-ids.kemkes.go.id/kfa');
  assert.equal(ms[0].category.coding[0].code, 'community');
  assert.equal(ms[0].dosage[0].route.coding[0].code, 'O');
  assert.ok(b.warnings.some((w) => /Jamu/.test(w)));
  // Observation fisik/fungsional
  const obs = by('Observation');
  const kode = obs.map((o) => o.code.coding[0].code);
  assert.ok(kode.includes('11391-0') && kode.includes('10191-5'), 'thorax & abdomen');
  assert.ok(kode.includes('67775-7'), 'kesadaran');
  assert.equal(obs.find((o) => o.code.coding[0].code === '67775-7').valueCodeableConcept.coding[0].code, '248234008');
  const psi = obs.filter((o) => o.code.coding[0].code === '8693-4');
  assert.deepEqual(psi.map((o) => o.valueCodeableConcept.coding[0].code).sort(), ['48694002', '74964007'], 'opsi tak dikenal dilewati');
  assert.equal(psi.find((o) => o.valueCodeableConcept.coding[0].code === '74964007').valueCodeableConcept.text, 'Kecenderungan bunuh diri');
  assert.equal(obs.find((o) => o.code.coding[0].code === '11391-0').category[0].coding[0].code, 'exam');
  // Discharge planning: kriteria Ya → masing-masing Observation OC000055
  const krit = obs.filter((o) => o.code.coding[0].code === 'OC000055');
  assert.deepEqual(krit.map((o) => o.valueCodeableConcept.coding[0].code).sort(), ['105436006', 'OV000072']);
  assert.equal(krit[0].code.coding[0].system, 'http://terminology.kemkes.go.id/CodeSystem/clinical-term');
  // ClinicalImpression riwayat perjalanan penyakit
  const ci = by('ClinicalImpression')[0];
  assert.equal(ci.code.coding[0].code, '312850006');
  assert.equal(ci.summary, 'Sesak 3 hari, demam.');
  assert.deepEqual(ci.problem, [{ reference: 'Condition/cond-1', display: 'J18.9 Pneumonia' }]);
  // Goal
  const goal = by('Goal')[0];
  assert.equal(goal.lifecycleStatus, 'planned');
  assert.equal(goal.category[0].coding[0].code, 'nursing');
  assert.equal(goal.expressedBy.reference, 'Practitioner/N10000001', 'tanpa IHS penulis → DPJP');
  assert.deepEqual(goal.addresses, [{ reference: 'Condition/cond-1' }]);
  // RiskAssessment — tanpa tingkat risiko dilewati
  const ra = by('RiskAssessment');
  assert.equal(ra.length, 1);
  assert.equal(ra[0].prediction[0].qualitativeRisk.coding[0].code, 'moderate');
  assert.equal(ra[0].prediction[0].outcome.coding[0].code, '429098002');
  assert.ok(b.warnings.some((w) => /Fall risk assessment/.test(w)));
  // MedicationAdministration dari eMAR
  const ma = by('MedicationAdministration');
  assert.equal(ma.length, 2, 'eMAR tanpa KFA dilewati');
  assert.equal(ma[0].status, 'completed');
  assert.equal(ma[0].category.coding[0].code, 'inpatient');
  assert.equal(ma[0].request.reference, 'MedicationRequest/mr-1');
  assert.equal(ma[0].context.reference, 'Encounter/enc-9');
  assert.equal(ma[0].contained[0].code.coding[0].code, '93001019');
  assert.equal(ma[0].medicationReference.reference, `#${ma[0].contained[0].id}`);
  assert.deepEqual(ma[0].dosage.dose, { value: 1, unit: 'TAB', system: 'http://terminology.hl7.org/CodeSystem/v3-orderableDrugForm', code: 'TAB' });
  assert.deepEqual(ma[1].dosage.dose, { value: 1, unit: 'g', system: 'http://unitsofmeasure.org', code: 'g' });
  assert.equal(ma[1].dosage.route.coding[0].code, 'P');
  assert.equal(ma[1].performer, undefined, 'perawat tanpa IHS → tanpa performer');
  assert.ok(b.warnings.some((w) => /1 pemberian obat/.test(w)));
  // CarePlan discharge (form + MPP)
  const cp = by('CarePlan');
  assert.equal(cp.length, 2);
  assert.equal(cp[0].category[0].coding[0].code, '736372004');
  assert.match(cp[0].description, /Estimasi pulang: 2026-11-17; Transportasi: Ambulans; Edukasi: Obat, Diet/);
  assert.match(cp[1].description, /home care/);
  // Semua waktu UTC, tanpa null
  const s = JSON.stringify(b.bundle);
  assert.ok(!s.includes('null'));
  for (const m of s.matchAll(/"(?:effectiveDateTime|issued|date|occurrenceDateTime|created|dateAsserted)":"([^"]+)"/g)) assert.match(m[1], FHIR_UTC_RE);
});

test('KLINIS_LANJUT: idempoten, menunggu Encounter, kriteria pulang "tidak masuk kriteria" & data kosong', () => {
  const fx = fxLanjut();
  const pertama = buildKlinisLanjut(fx, ctxL());
  const sent = new Set(ctxL().sent);
  const sentIds = new Map(ctxL().sentIds);
  pertama.meta.forEach((m, i) => {
    sent.add(`${m.entitas}:${m.entitas_id}:${m.resourceType}`);
    sentIds.set(`${m.entitas}:${m.entitas_id}:${m.resourceType}`, `id-${i}`);
  });
  assert.equal(buildKlinisLanjut(fx, ctxL({ sent, sentIds })).bundle, null, 'semua sudah terkirim → tidak ada bundle');
  assert.ok(buildKlinisLanjut(fx, { orgId: ORG }).missing.some((x) => /Encounter/.test(x)));
  const tidak = fxLanjut();
  tidak.klinisLanjut = { rencanaPulang: { id: 9, waktu: '2026-11-10 10:00:00', penulis: { ihs: 'N2' }, data: { umur_65: 'Tidak', keterbatasan_mobilitas: 'Tidak', perawatan_lanjutan: 'Tidak', bantuan_adl: 'Tidak' } } };
  const t = buildKlinisLanjut(tidak, ctxL());
  assert.deepEqual(t.bundle.entry.map((e) => e.resource.valueCodeableConcept?.coding[0].code), ['OV000073']);
  const sebagian = fxLanjut();
  sebagian.klinisLanjut = { rencanaPulang: { id: 9, waktu: '2026-11-10 10:00:00', penulis: {}, data: { umur_65: 'Tidak' } } };
  const sb = buildKlinisLanjut(sebagian, ctxL());
  assert.equal(sb.bundle, null);
  assert.ok(sb.warnings.some((w) => /belum lengkap/.test(w)));
  assert.deepEqual(buildKlinisLanjut({ ...fxLanjut(), klinisLanjut: {} }, ctxL()), { bundle: null, meta: [], warnings: [], missing: [] });
});

test('Dosis & rute eMAR → Quantity UCUM / orderableDrugForm & kode ATC', () => {
  assert.deepEqual(dosisQuantity('500 mg'), { value: 500, unit: 'mg', system: 'http://unitsofmeasure.org', code: 'mg' });
  assert.deepEqual(dosisQuantity('2,5 ml'), { value: 2.5, unit: 'mL', system: 'http://unitsofmeasure.org', code: 'mL' });
  assert.deepEqual(dosisQuantity('½ tablet'), { value: 0.5, unit: 'TAB', system: 'http://terminology.hl7.org/CodeSystem/v3-orderableDrugForm', code: 'TAB' });
  assert.equal(dosisQuantity('secukupnya'), null);
  assert.equal(dosisQuantity('1 tetes'), null, 'satuan tak terpetakan tidak dikarang');
  assert.equal(ruteAtcTeks('IV').code, 'P');
  assert.equal(ruteAtcTeks(''), null);
});

// =============================================================================
// N2-37 — ADT keluar
// =============================================================================
const dasarAdt = {
  controlId: 'DUJI0001',
  sendingApp: 'SIMRS',
  sendingFacility: 'RSUJI',
  receivingApp: 'RIS',
  pasien: { no_rm: '00012345', nama: 'SITI|AMINAH', tanggal_lahir: '1980-05-17', jenis_kelamin: 'P', alamat: 'Jl. Mawar 1', no_hp: '0812' },
  kunjungan: { no_registrasi: 'RI-20261117-0001', jenis: 'RI', unit_kode: 'MLT', unit_nama: 'Melati', kamar: 'M1', bed: 'B2', dokter_kode: 'D1', dokter_nama: 'dr. A', waktu_daftar: '2026-11-17 08:00:00', waktu_selesai: '2026-11-18 10:00:00' },
};

test('ADT^A01/A04/A08/A03: MSH-9 struktur, EVN, PID (escape), PV1 kelas/lokasi/no. kunjungan/waktu', () => {
  const a01 = H.parseHl7(H.bangunAdt({ ...dasarAdt, event: 'A01' }));
  const msh = H.segmen(a01, 'MSH');
  assert.equal(H.nilai(msh, 9, 1), 'ADT');
  assert.equal(H.nilai(msh, 9, 2), 'A01');
  assert.equal(H.nilai(msh, 9, 3), 'ADT_A01');
  assert.equal(H.nilai(H.segmen(a01, 'EVN'), 1), 'A01');
  const pid = H.segmen(a01, 'PID');
  assert.equal(H.nilai(pid, 3, 1), '00012345');
  assert.equal(H.nilai(pid, 3, 5), 'MR');
  assert.equal(H.nilai(pid, 5, 1), 'SITI|AMINAH');
  assert.equal(H.nilai(pid, 8), 'F');
  const pv1 = H.segmen(a01, 'PV1');
  assert.equal(H.nilai(pv1, 2), 'I');
  assert.equal(H.nilai(pv1, 3, 2), 'M1');
  assert.equal(H.nilai(pv1, 19), 'RI-20261117-0001');
  assert.equal(H.nilai(pv1, 44), '20261117080000');
  assert.equal(H.nilai(pv1, 45), '', 'A01 tanpa waktu pulang');
  const a03 = H.parseHl7(H.bangunAdt({ ...dasarAdt, event: 'A03' }));
  assert.equal(H.nilai(H.segmen(a03, 'MSH'), 9, 3), 'ADT_A03');
  assert.equal(H.nilai(H.segmen(a03, 'PV1'), 45), '20261118100000');
  const a04 = H.parseHl7(H.bangunAdt({ ...dasarAdt, event: 'A04', kunjungan: { ...dasarAdt.kunjungan, jenis: 'IGD' } }));
  assert.equal(H.nilai(H.segmen(a04, 'PV1'), 2), 'E');
  const a08 = H.parseHl7(H.bangunAdt({ ...dasarAdt, event: 'A08', kunjungan: null }));
  assert.equal(H.nilai(H.segmen(a08, 'PV1'), 2), 'N', 'pembaruan data pasien tanpa kunjungan');
  // Penyamaran log
  const samar = H.samarkanHl7(H.bangunAdt({ ...dasarAdt, event: 'A01' }));
  assert.ok(!samar.includes('SITI') && !samar.includes('Mawar') && !samar.includes('0812'));
  assert.ok(samar.includes('00012345'));
});

test('ADT^A40 gabung pasien: struktur ADT_A39 + MRG-1 No. RM duplikat; validasi event', () => {
  const t = H.bangunAdt({ ...dasarAdt, event: 'A40', mrg: { no_rm: '00099999' } });
  const m = H.parseHl7(t);
  assert.equal(H.nilai(H.segmen(m, 'MSH'), 9, 3), 'ADT_A39');
  assert.equal(H.nilai(H.segmen(m, 'MRG'), 1, 1), '00099999');
  assert.equal(H.segmen(m, 'PV1'), null);
  assert.throws(() => H.bangunAdt({ ...dasarAdt, event: 'A40' }), /MRG/);
  assert.throws(() => H.bangunAdt({ ...dasarAdt, event: 'A99' }), /tidak didukung/);
  assert.throws(() => H.bangunAdt({ ...dasarAdt, event: 'A01', kunjungan: null }), /kunjungan/);
});

// =============================================================================
// N2-39 — QIDO-RS
// =============================================================================
test('DICOMweb: ringkasan studi/seri/instance dari JSON DICOM; UID divalidasi', () => {
  const studi = ringkasStudi([
    { '0020000D': { vr: 'UI', Value: ['1.2.3.4'] }, '00080020': { vr: 'DA', Value: ['20261117'] }, '00080050': { vr: 'SH', Value: ['R2611170000062'] }, '00080061': { vr: 'CS', Value: ['CR', 'DX'] }, '00201208': { vr: 'IS', Value: [3] } },
    { '0020000D': { vr: 'UI', Value: ['bukan-uid'] } },
  ]);
  assert.deepEqual(studi, [{ study_uid: '1.2.3.4', tanggal: '20261117', jam: null, deskripsi: null, accession: 'R2611170000062', modalitas: ['CR', 'DX'], jumlah_series: null, jumlah_instance: 3 }]);
  assert.deepEqual(ringkasSeri([{ '0020000E': { Value: ['1.2.3.4.2'] }, '00200011': { Value: [2] } }, { '0020000E': { Value: ['1.2.3.4.1'] }, '00200011': { Value: [1] }, '00080060': { Value: ['CR'] } }]).map((s) => s.series_uid), ['1.2.3.4.1', '1.2.3.4.2']);
  assert.deepEqual(ringkasInstance([{ '00080018': { Value: ['1.2.3.4.1.1'] }, '00200013': { Value: [1] } }]), [{ instance_uid: '1.2.3.4.1.1', nomor: 1, jumlah_frame: 1 }]);
  assert.equal(uidValid('1.2.840.10008.1'), true);
  assert.equal(uidValid('1.2/../x'), false);
  assert.equal(uidValid('1'.repeat(65)), false);
  assert.equal(ringkasStudi(null).length, 0);
});
