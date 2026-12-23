/**
 * Uji paket B2 — SMPK (N2-10), Data Kelahiran (N2-11), use case program (N2-12), registri KJSU (N1-13).
 *
 *  A. Fungsi MURNI (selalu jalan): builder SMPK/Kelahiran/KIA/Gigi/MCU/TB-HIV/Registri, kode playbook,
 *     validasi skema SMPK & aturan kontekstual, NIK sementara (checksum), kriteria ICD registri, hari kerja.
 *  B. API + DB (dilewati bila DB_PORT=3306 / DB tidak terjangkau): SMPK (422/201/409/403/kunci surat),
 *     pemuat data use case → bundle fase SMPK, registri (pindai/kandidat, simpan, ajukan, verifikasi
 *     registrar≠verifikator, ekspor), form akta kelahiran, sakelar use case.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/satusehat-usecase-b2.test.js
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { buildSmpk, kodeVerifikasi, komponenInterval } = await import('../src/modules/satusehat/builders/smpk.js');
const { buildKelahiran, buildKia, interpretasiBeratLahir, interpretasiApgar, kodePenolong } = await import('../src/modules/satusehat/builders/kelahiran.js');
const { buildGigi, gigiSnomed } = await import('../src/modules/satusehat/builders/gigi.js');
const { buildMcu, rasioVisus } = await import('../src/modules/satusehat/builders/mcu.js');
const { buildProgram } = await import('../src/modules/satusehat/builders/program.js');
const { buildRegistri, interpretasiNihss, interpretasiGrace } = await import('../src/modules/satusehat/builders/registri.js');
const { buildEncounter, PHASES, ALL_PHASES } = await import('../src/modules/satusehat/bundle.builder.js');
const { smpkSchema, aturanKonteks, idFasyankes10, formatNikSementara, dataSuratLama } = await import('../src/modules/smpk/smpk.schema.js');
const { jenisDariIcd, cekKelengkapan, hariKerja, indikatorWaktu, SKEMA_DATA } = await import('../src/modules/registri-kjsu/registri.def.js');
const { cekAkta } = await import('../src/modules/kia/kelahiran-akta.js');
const { usiaTahun } = await import('../src/modules/satusehat/satusehat.usecase.data.js');

const SEMUA_AKTIF = { SMPK: true, KIA: true, KELAHIRAN: true, GIGI: true, MCU: true, TB: true, HIV: true, REG_KANKER: true, REG_STROKE: true, REG_JANTUNG: true, REG_URONEFRO: true };
const ctx = { orgId: '100025589', sent: new Set(), sentIds: new Map(), encounterId: 'enc-1' };
const dasarData = (useCase, extra = {}) => ({ pasien: { id: 1, ihs: 'P001', nama: 'Pasien Uji' }, dokter: { ihs: 'N001', nama: 'dr. Uji' }, diagnosa: [], useCase: { aktif: SEMUA_AKTIF, sentLintas: new Map(), ...useCase }, ...extra });
const resources = (b) => (b.bundle?.entry ?? []).map((e) => e.resource);
const byCode = (b, code) => resources(b).find((r) => (r.code?.coding ?? []).some((c) => c.code === code));

// =============================================================================
// A. Fungsi murni
// =============================================================================
const smpkContoh = {
  id: 7, no_surat: '001/SKM/RS/XI/2026', created_at: '2026-11-17 10:00:00', waktu_meninggal: '2026-11-17 08:30:00', tempat_meninggal: 'IGD', doa: 1,
  pemeriksa: { ihs: 'N009', nama: 'dr. Jaga' }, dokter: { ihs: 'N001', nama: 'dr. Uji' }, cara_kematian: 'KECELAKAAN',
  eksternal: { tanggal: '2026-11-17 07:00:00', deskripsi: 'Tabrakan sepeda motor', tempat: 'JALAN_RAYA' },
  janin: null, perempuan: { hamil_1th: 'YA', kondisi: 'NIFAS', berkontribusi: 'TIDAK' },
  lain: { operasi: 'TIDAK', dasar: { rekam_medis: true, pemeriksaan_luar: true, autopsi_forensik: false, autopsi_klinis: false } },
  penyebab: [
    { id: 11, baris: 'a', teks: 'Perdarahan intrakranial', icd10_kode: 'S06.5', interval_nilai: 1, interval_satuan: 'h' },
    { id: 12, baris: 'b', teks: 'Cedera kepala berat', icd10_kode: 'S06.9', interval_teks: 'beberapa menit' },
    { id: 13, baris: 'c', teks: 'Kecelakaan lalu lintas', icd10_kode: 'V29.9', interval_tidak_diketahui: 1 },
    { id: 14, baris: 'II', teks: 'Hipertensi', icd10_kode: 'I10', interval_nilai: 5, interval_satuan: 'a' },
  ],
  usia_tahun: 30, ibu: null,
};

test('SMPK: Observation & Composition sesuai Playbook SMPK v1.5', () => {
  const b = buildSmpk(dasarData({ smpk: smpkContoh, rs: { nama: 'RS Uji' } }), ctx);
  assert.deepEqual(b.missing, []);
  const comp = resources(b).find((r) => r.resourceType === 'Composition');
  assert.equal(comp.type.coding[0].code, '64297-5');
  assert.equal(comp.title, 'Sertifikat Medis Penyebab Kematian');
  assert.equal(comp.attester[0].mode, 'official');
  assert.equal(comp.identifier.system, 'http://sys-ids.kemkes.go.id/composition/100025589');
  assert.equal(comp.contained[0].type[0].coding[0].code, 'LT000002');
  const kodeSection = comp.section.map((s) => s.code.coding[0].code);
  assert.deepEqual(kodeSection, ['TK000258', '11374-6', 'TK000271', '79378-6', '69441-4']);
  assert.ok(comp.section[0].entry.some((e) => e.reference === '#tempat-meninggal'));
  // DoA: performer = petugas pemeriksa jenazah
  const doa = byCode(b, '63238001');
  assert.equal(doa.valueBoolean, true);
  assert.equal(doa.performer[0].reference, 'Practitioner/N009');
  assert.equal(byCode(b, '69449-7').valueCodeableConcept.coding[0].code, 'LA18034-1');
  assert.equal(byCode(b, 'TK000255').valueCodeableConcept.coding[0].code, '272510001');
  assert.equal(byCode(b, 'TK000264').valueCodeableConcept.coding[0].code, '255410009');
  // Penyebab: kategori persis Tabel 8, line-number & interval per baris
  const sebab = resources(b).filter((r) => r.code?.coding?.[0]?.code === '79378-6');
  assert.equal(sebab.length, 3);
  assert.equal(sebab[0].category[0].coding[0].system, 'http://terminology.hl7.org/CodeSystem/condition-category');
  assert.equal(sebab[0].component[0].code.coding[0].code, 'line-number');
  assert.equal(sebab[0].component[1].valueQuantity.code, 'h');
  assert.equal(sebab[1].component[1].code.coding[0].code, 'TK000259');
  assert.equal(sebab[1].component[1].valueString, 'beberapa menit');
  assert.equal(sebab[2].component[1].dataAbsentReason.coding[0].code, 'asked-unknown');
  const II = byCode(b, '69441-4');
  assert.equal(II.component.length, 1);
  assert.equal(II.component[0].valueQuantity.code, 'a');
  // dasar diagnosis 5 komponen boolean (lainnya tidak diisi → 4)
  assert.equal(byCode(b, 'TK000635').component.length, 4);
});

test('SMPK: prasyarat, use case nonaktif, idempoten, verify-code', () => {
  const tanpaEnc = buildSmpk(dasarData({ smpk: smpkContoh }), { ...ctx, encounterId: null });
  assert.ok(tanpaEnc.missing.some((m) => m.includes('Encounter')));
  const off = buildSmpk(dasarData({ smpk: smpkContoh, aktif: { SMPK: false } }), ctx);
  assert.equal(off.bundle, null);
  assert.match(off.warnings[0], /nonaktif/);
  const sudah = buildSmpk(dasarData({ smpk: smpkContoh }), { ...ctx, sent: new Set(['smpk:7:Composition']), sentIds: new Map([['smpk:7:Composition', 'C1']]) });
  assert.ok(!resources(sudah).some((r) => r.resourceType === 'Composition'));
  assert.deepEqual(kodeVerifikasi({ component: [{ code: { coding: [{ code: 'verify-code' }] }, valueCodeableConcept: { coding: [{ system: 'http://hl7.org/fhir/sid/icd-10', code: 'V29.9', display: 'Motorcycle rider' }] } }] }), { kode: 'V29.9', display: 'Motorcycle rider' });
  assert.equal(kodeVerifikasi({ component: [] }), null);
  assert.equal(komponenInterval({ baris: 'd', interval_nilai: 2, interval_satuan: 'wk' }).code.coding[0].code, 'TK000261');
});

test('SMPK: bayi — focus ibu & lama hidup', () => {
  const s = { ...smpkContoh, cara_kematian: 'SAKIT', eksternal: null, perempuan: null, doa: 0, janin: { kembar: 'TIDAK', lahir_mati: 'TIDAK', lama_hidup_jam: 5, waktu_lahir: '03:15', berat_lahir: 1200, usia_kehamilan: 30, usia_ibu: 25, kondisi_ibu: 'M6', kondisi_ibu_lain: 'Preeklamsia berat' }, ibu: { ihs: 'P-IBU', nama: 'Ibu' } };
  const b = buildSmpk(dasarData({ smpk: s }), ctx);
  assert.equal(byCode(b, '45371-2').focus[0].reference, 'Patient/P-IBU');
  assert.equal(byCode(b, '57715-5').valueTime, '03:15:00');
  assert.equal(byCode(b, 'TK000256').valueQuantity.code, 'h');
  assert.equal(byCode(b, 'TK000257').valueString, 'Preeklamsia berat');
  assert.equal(byCode(b, '8339-4').category[0].coding[0].code, 'vital-signs');
  assert.ok(resources(b).find((r) => r.resourceType === 'Composition').section.some((x) => x.code.coding[0].code === '276507005'));
});

const bodySmpk = (extra = {}) => ({
  kunjungan_id: 1, dokter_id: 1, tanggal: '2026-11-17', waktu_meninggal: '2026-11-16 08:30', tempat_meninggal: 'RS', doa: false, cara_kematian: 'SAKIT',
  lain: { operasi: 'TIDAK', dasar: { rekam_medis: true } },
  penyebab: [{ baris: 'a', teks: 'Pneumonia', icd10_kode: 'j18.9', interval_nilai: 3, interval_satuan: 'd' }],
  ...extra,
});

test('SMPK: validasi skema (format WHO & playbook)', () => {
  assert.equal(smpkSchema.safeParse(bodySmpk()).success, true);
  assert.equal(smpkSchema.parse(bodySmpk()).penyebab[0].icd10_kode, 'J18.9');
  const gagal = (b) => smpkSchema.safeParse(b).error?.issues.map((i) => i.message).join(' | ') ?? '';
  assert.match(gagal(bodySmpk({ penyebab: [{ baris: 'b', teks: 'Sepsis', icd10_kode: 'A41.9', interval_tidak_diketahui: true }] })), /I\.a/);
  assert.match(gagal(bodySmpk({ penyebab: [{ baris: 'a', teks: 'Syok', icd10_kode: 'R57.9', interval_tidak_diketahui: true }, { baris: 'c', teks: 'X', icd10_kode: 'A41.9', interval_tidak_diketahui: true }] })), /berurutan/);
  assert.match(gagal(bodySmpk({ penyebab: [{ baris: 'a', teks: 'Syok', interval_tidak_diketahui: true }] })), /ICD-10 wajib/);
  assert.match(gagal(bodySmpk({ penyebab: [{ baris: 'a', teks: 'Syok', icd10_kode: 'R57.9' }] })), /interval/i);
  assert.match(gagal(bodySmpk({ penyebab: [{ baris: 'a', teks: 'Syok', icd10_kode: 'R57.9', interval_nilai: 2 }] })), /Satuan/);
  assert.match(gagal(bodySmpk({ cara_kematian: 'KECELAKAAN' })), /eksternal/i);
  assert.match(gagal(bodySmpk({ tempat_meninggal: 'DOA', doa: true })), /pemeriksa/);
  assert.match(gagal(bodySmpk({ lain: { operasi: 'YA', tanggal_operasi: '2026-09-01', alasan_operasi: 'Laparotomi', dasar: { rekam_medis: true } } })), /4 minggu/);
  assert.match(gagal(bodySmpk({ lain: { operasi: 'TIDAK', dasar: {} } })), /dasar diagnosis/);
  assert.match(gagal(bodySmpk({ lain: { operasi: 'TIDAK', dasar: { autopsi_klinis: true } } })), /autopsi/);
});

test('SMPK: aturan kontekstual (bayi, perempuan usia subur) & data surat lama', () => {
  const b = smpkSchema.parse(bodySmpk());
  const bayi = aturanKonteks({ ...b, waktu_meninggal: '2026-11-16 08:30:00' }, { tanggal_lahir: '2026-11-16', jam_lahir: '02:00:00', jenis_kelamin: 'L' });
  assert.ok(bayi.errors['janin.berat_lahir']);
  assert.ok(bayi.errors['janin.lama_hidup_jam']);
  const pr = aturanKonteks(b, { tanggal_lahir: '1995-01-01', jenis_kelamin: 'P' });
  assert.ok(pr.errors['perempuan.hamil_1th']);
  const lk = aturanKonteks({ ...b, perempuan: { hamil_1th: 'YA' } }, { tanggal_lahir: '1995-01-01', jenis_kelamin: 'L' });
  assert.deepEqual(lk.errors, {});
  assert.equal(lk.data.perempuan, null);
  assert.ok(aturanKonteks(b, { tanggal_lahir: '2027-01-01', jenis_kelamin: 'L' }).errors.waktu_meninggal);
  const lama = dataSuratLama({ ...b, penyebab: [...b.penyebab, { baris: 'b', teks: 'Sepsis', icd10_kode: 'A41.9' }] });
  assert.equal(lama.sebab_langsung, 'Pneumonia (J18.9)');
  assert.equal(lama.sebab_dasar, 'A41.9 Sepsis');
  assert.equal(lama.cara_kematian, 'Wajar (sakit)');
});

test('SMPK: NIK sementara jenazah tanpa identitas (checksum playbook v1.3)', () => {
  assert.equal(idFasyankes10('100025589'), '1000255899');
  assert.equal(idFasyankes10('1000255899'), '1000255899');
  assert.equal(idFasyankes10('abc'), null);
  assert.equal(formatNikSementara('100025589', 2026, 5), '0-1000255899-26-005');
});

test('Encounter DoA: serviceType 85 & reasonCode 63238001', () => {
  const data = { kunjungan: { id: 1, no_registrasi: 'R1', jenis: 'IGD', status: 'DILAYANI', waktu_daftar: '2026-11-17 08:00:00', waktu_mulai: '2026-11-17 08:05:00' }, pasien: { ihs: 'P1', nama: 'X' }, dokter: { ihs: 'N1', nama: 'dr' }, location: { id: 'L1', nama: 'IGD' }, locations: [], triase: [{ data: { doa: true } }] };
  const { resource } = buildEncounter(data, { orgId: 'O1' }, { status: 'in-progress' });
  assert.equal(resource.serviceType.coding[0].code, '85');
  assert.equal(resource.reasonCode[0].coding[0].code, '63238001');
  const biasa = buildEncounter({ ...data, triase: [] }, { orgId: 'O1' }, { status: 'in-progress' }).resource;
  assert.equal(biasa.serviceType, undefined);
  for (const f of ['SMPK', 'KIA', 'KELAHIRAN', 'GIGI', 'MCU', 'PROGRAM', 'REGISTRI']) {
    assert.ok(PHASES[f], f);
    assert.ok(ALL_PHASES.includes(f), f);
  }
});

const lahirContoh = {
  id: 21, urutan: 1, waktu_lahir: '2026-11-15 03:15:00', status_lahir: 'HIDUP', berat_lahir_gram: 2300, panjang_badan_cm: 46, lingkar_kepala_cm: 32, usia_gestasi_minggu: 36,
  cara_lahir: 'SC', apgar_1: 6, apgar_5: 8, apgar_10: null, imd: 1, penolong: { ihs: 'N5', nama: 'dr. SpOG', profesi: 'DOKTER_SPESIALIS', spesialisasi: 'Obstetri & Ginekologi (Sp.OG)' },
  bayi: { pasien_id: 99, ihs: 'P-BAYI', nama: 'BY NY UJI', kunjungan_id: 100, encounter_id: 'enc-bayi' },
};

test('Data Kelahiran: RelatedPerson, Observation, DocumentReference & Task akta', () => {
  const akta = {
    status: 'SIAP', tanggal_lapor: '2026-11-16 09:00:00', lokasi_persalinan: 'RUMAH_SAKIT', anak_ke: 2, golongan_darah: 'O', rhesus: 'POS', updated_at: '2026-11-16 09:00:00',
    pihak: { ibu: { nik: '3201010101010001', nama: 'Ibu Uji', tanggal_lahir: '1995-01-01' }, ayah: { nik: '3201010101010002', nama: 'Ayah Uji' }, pelapor: { nik: '3201010101010002', nama: 'Ayah Uji', no_hp: '08123456789' }, saksi: [{ nik: '3201010101010003', nama: 'Saksi' }] },
    dokumen: { skl: { data: 'JVBERi0=', mime: 'application/pdf', nama: 'skl.pdf', created_at: '2026-11-16 09:00:00' } },
  };
  const b = buildKelahiran(dasarData({ kelahiran: [{ ...lahirContoh, akta }] }), ctx);
  assert.deepEqual(b.missing, []);
  const rs = resources(b);
  const rp = rs.filter((r) => r.resourceType === 'RelatedPerson');
  assert.deepEqual(rp.map((r) => r.relationship[0].coding[0].code), ['NMTH', 'NFTH', 'pelapor-kelahiran', 'saksi-kelahiran']);
  assert.equal(rp[0].patient.reference, 'Patient/P-BAYI');
  assert.equal(byCode(b, '8339-4').interpretation[0].coding[0].code, '276610007');
  assert.equal(byCode(b, '8339-4').encounter.reference, 'Encounter/enc-bayi');
  assert.equal(byCode(b, '882-1').valueCodeableConcept.coding[0].code, 'LA21321-7');
  assert.equal(byCode(b, 'OC000013').valueCodeableConcept.coding[0].code, '11935004');
  assert.equal(byCode(b, 'OC000013').subject.reference, 'Patient/P001');
  const doc = rs.find((r) => r.resourceType === 'DocumentReference');
  assert.equal(doc.type.coding[0].code, 'surat-lahir');
  assert.equal(doc.content[0].attachment.data, 'JVBERi0=');
  const task = rs.find((r) => r.resourceType === 'Task');
  assert.equal(task.code.coding[0].code, '444561001');
  assert.equal(task.intent, 'instance-order');
  assert.equal(task.encounter.reference, 'Encounter/enc-1');
  // bayi belum ber-IHS → prasyarat
  const tanpa = buildKelahiran(dasarData({ kelahiran: [{ ...lahirContoh, bayi: { ...lahirContoh.bayi, ihs: null }, akta }] }), ctx);
  assert.ok(tanpa.missing[0].includes('IHS'));
  // nonaktif (sandbox) → tidak dikirim
  assert.equal(buildKelahiran(dasarData({ kelahiran: [{ ...lahirContoh, akta }], aktif: {} }), ctx).bundle, null);
  // BB yang sudah terkirim lewat kunjungan bayi tidak dikirim ulang
  const lintas = buildKelahiran(dasarData({ kelahiran: [{ ...lahirContoh, akta }], sentLintas: new Map([['kia_lahir_bb:21:Observation', 'OBS-BB']]) }), ctx);
  assert.equal(byCode(lintas, '8339-4'), undefined);
});

test('Data Kelahiran: kelengkapan form akta', () => {
  const e = cekAkta({ status: 'SIAP', pihak: { ibu: { nik: '3201010101010001', nama: 'Ibu' }, ayah: { nik: '3201010101010001', nama: 'Ayah' }, pelapor: null, saksi: [] } }, { waktu_lahir: '2026-11-15 03:15:00' });
  assert.ok(e['pihak.pelapor.nik']);
  assert.ok(e['pihak.saksi.0.nik']);
  assert.ok(e.tanggal_lapor);
  assert.ok(e['pihak.ayah.nik']);
  assert.deepEqual(cekAkta({ status: 'DRAF', pihak: {}, tanggal_lapor: '2026-11-14 00:00:00' }, { waktu_lahir: '2026-11-15 03:15:00' }), { tanggal_lapor: 'Tanggal lapor sebelum waktu lahir' });
});

test('KIA: INC (ibu) & Neonatus (bayi) + SHK', () => {
  const ibu = buildKia(dasarData({ kelahiran: [lahirContoh], kebidanan: { id: 5, waktu: '2026-11-15 01:00:00', data: { gravida: 2, para: 1, abortus: 0 }, penulis: { ihs: 'N7', nama: 'Bidan' } } }), ctx);
  assert.equal(byCode(ibu, '57071-3').valueCodeableConcept.coding[0].code, '200144004');
  assert.equal(byCode(ibu, '18185-9').valueQuantity.code, 'wk');
  assert.equal(byCode(ibu, '11996-6').valueInteger, 2);
  assert.equal(byCode(ibu, '69043-8').valueInteger, 0);
  const bayi = buildKia(dasarData({ lahirBayi: lahirContoh, shk: [{ id: 3, tanggal: '2026-11-17' }] }), ctx);
  assert.equal(byCode(bayi, '9272-6').interpretation[0].coding[0].code, '77362009');
  assert.equal(byCode(bayi, '9274-2').interpretation[0].coding[0].code, '275307002');
  assert.equal(byCode(bayi, '9271-8'), undefined);
  assert.equal(byCode(bayi, '8290-9').valueQuantity.value, 32);
  assert.equal(byCode(bayi, '431868002').status, 'completed');
  assert.equal(byCode(bayi, '400984005').resourceType, 'Procedure');
  const penyulit = buildKia(dasarData({ kelahiran: [{ ...lahirContoh, cara_lahir: 'SPONTAN_PENYULIT' }] }), ctx);
  assert.equal(byCode(penyulit, '57071-3'), undefined);
  assert.ok(penyulit.warnings.some((w) => w.includes('cara persalinan')));
  assert.equal(interpretasiBeratLahir(4000).coding[0].code, '276613009');
  assert.equal(interpretasiBeratLahir(999).coding[0].code, '276612004');
  assert.equal(interpretasiApgar(3).coding[0].code, '57284007');
  assert.equal(kodePenolong({ profesi: 'BIDAN' }).code, '309453006');
  assert.equal(kodePenolong({ profesi: 'PERAWAT' }).code, '74964007');
});

test('Gigi: odontogram per gigi/permukaan (Lampiran 1–10)', () => {
  assert.deepEqual(gigiSnomed(36), ['866006002', 'Structure of permanent mandibular left first molar tooth']);
  assert.deepEqual(gigiSnomed(85), ['61868007', 'Structure of deciduous mandibular right second molar tooth']);
  assert.equal(gigiSnomed(19), null);
  const o = { id: 4, tanggal: '2026-11-17 09:00:00', dokter: { ihs: 'NG', nama: 'drg' }, oklusi: 'CROSS_BITE', torus_palatinus: 'KECIL', palatum: 'DALAM', diastema: '11-21 1 mm', gigi_anomali: '', d_tetap: 1, m_tetap: 0, f_tetap: 2,
    gigi: [{ gigi: 36, kondisi: null, permukaan: { O: 'car', M: 'amf' } }, { gigi: 11, kondisi: null, permukaan: { I: 'cof' } }, { gigi: 46, kondisi: 'mis', permukaan: {} }, { gigi: 17, kondisi: 'rot', permukaan: {} }] };
  const b = buildGigi(dasarData({ odontogram: o }), ctx);
  const odo = resources(b).filter((r) => r.code.coding[0].code === 'OC000061');
  assert.equal(odo.length, 4);
  const karies = odo.find((r) => r.component.some((c) => c.valueCodeableConcept.coding[0].code === '80967001'));
  assert.equal(karies.bodySite.coding[0].code, '866006002');
  assert.equal(karies.component[0].valueCodeableConcept.coding[0].code, '257885003');
  const insisal = odo.find((r) => r.bodySite.coding[0].code === '422653006');
  assert.equal(insisal.component.length, 1);
  assert.ok(b.warnings[0].includes('rot') && b.warnings[0].includes('permukaan I'));
  assert.equal(byCode(b, '25272006').valueCodeableConcept.coding[0].code, '109495004');
  assert.equal(byCode(b, '734009000').valueCodeableConcept.coding[0].code, 'OV000087');
  assert.equal(byCode(b, '81256000').valueCodeableConcept.coding[0].code, 'OV000088');
  assert.equal(byCode(b, '251318008').valueInteger, 2);
});

test('MCU: kelaikan, gaya hidup, lingkar perut, visus, buta warna', () => {
  const m = { id: 8, kesimpulan: 'TEMPORARY_UNFIT', catatan_kesimpulan: 'Hipertensi belum terkontrol', saran: 'Kontrol 2 minggu', disimpulkan_at: '2026-11-17 10:00:00', dokter: { ihs: 'N1', nama: 'dr' },
    data: { anamnesis: { merokok: 'Ya, ≥ 10 batang/hari', alkohol: 'Tidak' }, fisik: { lingkar_perut_cm: 95, tinggi_cm: 170, berat_kg: 80 }, visus: { od: '6/6', os: '6/9', buta_warna: 'Buta warna parsial' }, spirometri: { fvc: 80 } } };
  const b = buildMcu(dasarData({ mcu: m, jenisKelamin: 'L' }), ctx);
  assert.equal(byCode(b, '901681000000103').valueCodeableConcept.coding[0].code, 'TK000714');
  assert.match(byCode(b, '901681000000103').note[0].text, /Saran/);
  assert.equal(byCode(b, '72166-2').valueCodeableConcept.coding[0].code, '77176002');
  assert.equal(byCode(b, '11331-6').valueCodeableConcept.coding[0].code, '105542008');
  assert.equal(byCode(b, '396552003').interpretation[0].coding[0].code, '248311001');
  assert.equal(byCode(b, '39156-5').valueQuantity.value, 27.7);
  assert.equal(byCode(b, '98504-4').valueRatio.denominator.value, 9);
  assert.equal(byCode(b, '193683001').valueCodeableConcept.coding[0].code, '1208840000');
  assert.ok(b.warnings.some((w) => w.includes('spirometri')));
  assert.equal(rasioVisus('1/60').denominator.value, 60);
  assert.equal(rasioVisus('LP'), null);
});

test('TB & HIV: EpisodeOfCare, Q0001, status HIV/DM, CarePlan; HIV populasi & terduga', () => {
  const data = dasarData(
    { program: { tb: [{ id: 31, icd10_kode: 'A15.0', created_at: '2026-11-10 10:00:00', data: { tanggal_diagnosis: '2026-11-10', tipe_diagnosis: 'BAKTERIOLOGIS', lokasi_anatomi: 'PARU', riwayat_pengobatan: 'KAMBUH', hasil_tcm: 'RIF_RES', status_hiv: 'NEGATIF', status_dm: 'YA', paduan_oat: 'KAT1', tanggal_mulai_obat: '2026-11-11', tindak_lanjut: 'DIOBATI_RS' } }], hiv: [{ id: 32, created_at: '2026-11-10', data: { jenis: 'HIV', hasil: 'REAKTIF', populasi: 'LSL', tanggal_tes: '2026-11-10' } }], episodeTb: null } },
    { diagnosa: [{ id: 501, kode: 'A15.0', nama: 'TB paru' }] },
  );
  const b = buildProgram(data, { ...ctx, sentIds: new Map([['diagnosa:501:Condition', 'COND-1']]) });
  const eps = resources(b).filter((r) => r.resourceType === 'EpisodeOfCare');
  assert.equal(eps.length, 2);
  assert.equal(eps[0].type[0].coding[0].code, 'TB-RO');
  assert.equal(eps[0].diagnosis[0].condition.reference, 'Condition/COND-1');
  assert.deepEqual(eps[0].statusHistory.map((s) => s.status), ['waitlist', 'active']);
  assert.equal(eps[1].status, 'waitlist');
  assert.equal(eps[1].type[0].coding[0].code, 'HIV');
  const q = resources(b).find((r) => r.resourceType === 'QuestionnaireResponse');
  assert.equal(q.questionnaire, 'https://fhir.kemkes.go.id/Questionnaire/Q0001');
  assert.deepEqual(q.item[0].item.map((i) => i.answer[0].valueCoding.code), ['QRI000002', 'relapse', '154283005']);
  assert.equal(byCode(b, '55277-8').valueCodeableConcept.coding[0].code, '260385009');
  assert.equal(byCode(b, '33248-6').valueCodeableConcept.coding[0].code, '10828004');
  assert.equal(byCode(b, '106229004').valueCodeableConcept.coding[0].code, 'tb-bac');
  const cp = resources(b).filter((r) => r.resourceType === 'CarePlan');
  assert.equal(cp[0].activity[0].detail.productCodeableConcept.coding[0].code, 'CP000007');
  assert.equal(cp[0].activity[0].detail.status, 'in-progress');
  assert.equal(byCode(b, 'TK000034').component[0].code.coding[0].code, '472986005');
  // episode TB pasien yang sudah ada dipakai ulang, tidak dibuat ganda
  const ulang = buildProgram({ ...data, useCase: { ...data.useCase, program: { ...data.useCase.program, hiv: [], episodeTb: 'EOC-LAMA' } } }, ctx);
  assert.equal(resources(ulang).filter((r) => r.resourceType === 'EpisodeOfCare').length, 0);
  // sandbox nonaktif
  assert.equal(buildProgram({ ...data, useCase: { ...data.useCase, aktif: {} } }, ctx).bundle, null);
});

test('Registri KJSU: kriteria ICD, kelengkapan, indikator waktu, builder', () => {
  assert.deepEqual(jenisDariIcd('I12.0'), ['JANTUNG', 'URONEFRO']);
  assert.deepEqual(jenisDariIcd('C50.9'), ['KANKER']);
  assert.deepEqual(jenisDariIcd('N08.3'), ['URONEFRO']);
  assert.deepEqual(jenisDariIcd('I63.9'), ['STROKE']);
  assert.deepEqual(jenisDariIcd('N39.0'), []);
  assert.deepEqual(jenisDariIcd('D10.0'), []);
  assert.equal(hariKerja('2026-11-13', '2026-11-17'), 2); // Jumat → Selasa: Senin & Selasa
  const st = SKEMA_DATA.STROKE.parse({ waktu_onset: '2026-11-17T06:00', waktu_tiba: '2026-11-17 07:00', jenis_stroke: 'PIS', nihss_masuk: '12', mrs_pra: 1, disfagia: 'GANGGUAN', trombolisis: true, agen_trombolitik: 'ALTEPLASE', waktu_trombolisis: '2026-11-17 06:50' });
  const e = cekKelengkapan('STROKE', st);
  assert.ok(e.waktu_trombolisis && e.trombolisis);
  assert.equal(indikatorWaktu('JANTUNG', { reperfusi: 'PCI_PRIMER', waktu_tiba: '2026-11-17 07:00', waktu_wire: '2026-11-17 08:15' }).pintu_ke_balon, 75);
  assert.ok(cekKelengkapan('KANKER', { topografi: 'C50.2', morfologi: '8520/3', dasar_diagnosis: 'HISTO_PRIMER', lateralitas: 'KIRI', t: 'T2', n: 'N0', m: 'M1', stadium: 'IIA' }).stadium);
  assert.equal(SKEMA_DATA.KANKER.safeParse({ morfologi: '8520,3' }).success, false);
  assert.equal(interpretasiNihss(4).coding[0].code, 'IP099352');
  assert.equal(interpretasiNihss(25).coding[0].code, 'IP099355');
  assert.equal(interpretasiGrace(120).coding[0].code, '25594002');

  const kasus = (jenis, data) => ({ id: 40, jenis, icd10_kode: 'I63.9', diagnosa_id: 600, tanggal_diagnosis: '2026-11-17', verifikasi_at: '2026-11-17 12:00:00', verifikator: { ihs: 'NV', nama: 'dr. Verif' }, data });
  const sid = { ...ctx, sentIds: new Map([['diagnosa:600:Condition', 'COND-9']]) };
  const s = buildRegistri(dasarData({ registri: [kasus('STROKE', { waktu_tiba: '2026-11-17 07:00:00', nihss_masuk: 8, mrs_pra: 2, disfagia: 'NORMAL', merokok: 'MANTAN', trombolisis: true, waktu_trombolisis: '2026-11-17 07:40:00' })] }), sid);
  assert.deepEqual(s.missing, []);
  const eoc = resources(s).find((r) => r.resourceType === 'EpisodeOfCare');
  assert.equal(eoc.type[0].coding[0].code, 'CVD');
  assert.equal(byCode(s, '72089-6').interpretation[0].coding[0].code, 'IP099353');
  assert.equal(byCode(s, '75859-9').valueCodeableConcept.coding[0].code, 'LA6113-0');
  assert.equal(byCode(s, '99.10').resourceType, 'Procedure');
  const comp = resources(s).find((r) => r.resourceType === 'Composition');
  assert.equal(comp.type.coding[0].code, 'TK000006');
  assert.deepEqual(comp.section.map((x) => x.code.coding[0].code), ['TK000002', 'TK000008', 'TK000005', 'TK000004']);
  const u = buildRegistri(dasarData({ registri: [kasus('URONEFRO', { hipertensi: true, ht_obat: true, ht_terkontrol: false, batu: true, batu_lokasi: 'GINJAL_KIRI', hidronefrosis: 'G2', egfr: 25, dialisis: 'HD', tanggal_mulai_dialisis: '2026-01-02', status_vital: 'MENINGGAL', tanggal_meninggal: '2026-11-17' })] }), sid);
  assert.equal(byCode(u, '38341003').component.length, 2);
  assert.equal(byCode(u, '95566004').bodySite.coding[0].code, '18639004');
  assert.equal(byCode(u, '39.95').code.coding[0].system, 'http://hl7.org/fhir/sid/icd-9-cm');
  assert.equal(resources(u).find((r) => r.resourceType === 'EpisodeOfCare').status, 'finished');
  const kk = buildRegistri(dasarData({ registri: [kasus('KANKER', { t: 'T2', n: 'N0', m: 'M0', stadium: 'IIA', topografi: 'C50.2', morfologi: '8520/3' })] }), sid);
  const tnm = resources(kk).find((r) => r.resourceType === 'Condition' && r.code.text === 'TNM Klinis');
  assert.deepEqual(tnm.code.coding.map((c) => c.code), ['T2', 'N0', 'M0']);
  assert.equal(tnm.stage[0].summary.coding[0].code, '52774001');
  const off = buildRegistri(dasarData({ registri: [kasus('KANKER', {})], aktif: { REG_KANKER: false } }), sid);
  assert.equal(off.bundle, null);
  assert.ok(off.warnings[0].includes('nonaktif'));
  const tanpaIhs = buildRegistri(dasarData({ registri: [{ ...kasus('STROKE', {}), verifikator: { ihs: null, nama: 'x' } }] }), sid);
  assert.ok(tanpaIhs.missing[0].includes('verifikator'));
  assert.equal(usiaTahun('2000-11-18', '2026-11-17'), 25);
  assert.equal(usiaTahun('2026-10-18', '2026-11-17'), 0.08);
});

// =============================================================================
// B. API + DB
// =============================================================================
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
let dbOk = Number(env.DB_PORT) !== 3306;
let ref = null;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM smpk LIMIT 1');
    await queryOne('SELECT 1 FROM registri_kjsu_kasus LIMIT 1');
    ref = {
      unit: await queryOne("SELECT id FROM unit WHERE jenis = 'POLI' AND aktif = 1 ORDER BY id LIMIT 1"),
      penjamin: await queryOne('SELECT id FROM penjamin ORDER BY id LIMIT 1'),
      dokter: await queryOne("SELECT n.id, pg.id AS pengguna_id, pg.token_versi FROM nakes n JOIN pengguna pg ON pg.nakes_id = n.id JOIN peran pr ON pr.id = pg.peran_id WHERE n.profesi IN ('DOKTER','DOKTER_SPESIALIS') AND n.aktif = 1 AND pg.aktif = 1 AND JSON_CONTAINS(pr.izin, '\"registri.verifikasi\"') ORDER BY n.id LIMIT 1"),
      icd: await queryOne("SELECT kode FROM icd10 WHERE kode IN ('J18.9','I10','E11.9') ORDER BY kode LIMIT 1"),
      stroke: await queryOne("SELECT kode FROM icd10 WHERE kode LIKE 'I63%' ORDER BY kode LIMIT 1"),
    };
    if (!ref.unit || !ref.penjamin || !ref.dokter || !ref.icd || !ref.stroke) dbOk = false;
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan data demo & migrasi 685–688 tidak tersedia' };
const T = Date.now().toString(36).slice(-6).toUpperCase();
const ids = { pasien: [], kunjungan: [], peran: [], pengguna: [] };
const cookies = {};
let server;
let base;
let siap = null;

async function buatPasien(nama, jk, lahir, nik = null) {
  const r = await query('INSERT INTO pasien (no_rm, nik, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, ?, ?, ?)', [`B2${T}${ids.pasien.length}`, nik, `UJI B2 ${nama} ${T}`, jk, lahir]);
  ids.pasien.push(r.insertId);
  return r.insertId;
}
async function buatKunjungan(pasienId) {
  const r = await query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status, waktu_daftar, waktu_selesai) VALUES (?, ?, 'RJ', ?, ?, ?, 'SELESAI', '2026-11-16 07:00:00', '2026-11-16 10:00:00')",
    [`B2${T}${ids.kunjungan.length}`, pasienId, ref.unit.id, ref.dokter.id, ref.penjamin.id],
  );
  ids.kunjungan.push(r.insertId);
  return r.insertId;
}
const sesi = (penggunaId, ver) => `simrs_at=${jwt.sign({ sub: String(penggunaId), ver, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
async function call(siapa, method, path, body) {
  const res = await fetch(base + path, { method, headers: { 'X-Requested-With': 'simrs', 'Content-Type': 'application/json', Cookie: cookies[siapa] }, body: body ? JSON.stringify(body) : undefined });
  const ct = res.headers.get('content-type') ?? '';
  return { status: res.status, json: ct.includes('json') ? await res.json() : null, ct };
}

function persiapan() {
  siap ??= (async () => {
    const { createApp } = await import('../src/app.js');
    const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
    cookies.sa = sesi(admin.id, admin.token_versi);
    cookies.dokter = sesi(ref.dokter.pengguna_id, ref.dokter.token_versi);
    const pr = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 10, ?)', [`UJB2_${T}`, `Uji B2 ${T}`, JSON.stringify(['dashboard.lihat'])]);
    ids.peran.push(pr.insertId);
    const pg = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, 'x', ?)", [`ujb2.${T}`.toLowerCase(), `Uji B2 ${T}`, pr.insertId]);
    ids.pengguna.push(pg.insertId);
    const u = await queryOne('SELECT token_versi FROM pengguna WHERE id = ?', [pg.insertId]);
    cookies.tanpa = sesi(pg.insertId, u.token_versi);
    server = createApp().listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
  })();
  return siap;
}

test('API SMPK: validasi, terbit, konflik, izin, kunci surat, data use case → bundle', opts, async () => {
  await persiapan();
  const pasien = await buatPasien('SMPK', 'P', '1990-05-05', '3201014505900001');
  const kid = await buatKunjungan(pasien);
  const body = { ...bodySmpk({ kunjungan_id: kid, dokter_id: ref.dokter.id, waktu_meninggal: '2026-11-16 09:30' }), penyebab: [{ baris: 'a', teks: 'Pneumonia berat', icd10_kode: ref.icd.kode, interval_nilai: 3, interval_satuan: 'd' }] };
  // perempuan 36 th tanpa status kehamilan → 422
  let r = await call('sa', 'POST', '/smpk', body);
  assert.equal(r.status, 422, JSON.stringify(r.json));
  assert.ok(r.json.error?.fields?.['perempuan.hamil_1th'] || JSON.stringify(r.json).includes('perempuan.hamil_1th'));
  // ICD tak dikenal → 422
  r = await call('sa', 'POST', '/smpk', { ...body, perempuan: { hamil_1th: 'TIDAK' }, penyebab: [{ ...body.penyebab[0], icd10_kode: 'Z99.99' }] });
  assert.equal(r.status, 422);
  // tanpa izin → 403
  r = await call('tanpa', 'POST', '/smpk', { ...body, perempuan: { hamil_1th: 'TIDAK' } });
  assert.equal(r.status, 403);
  // sukses → 201
  r = await call('sa', 'POST', '/smpk', { ...body, perempuan: { hamil_1th: 'TIDAK' } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const { id, surat_id: suratId, no_surat: noSurat } = r.json.data;
  assert.match(noSurat, /\/SKM\//);
  const p = await queryOne('SELECT is_meninggal, tanggal_meninggal FROM pasien WHERE id = ?', [pasien]);
  assert.equal(Number(p.is_meninggal), 1);
  const surat = await queryOne('SELECT data FROM surat WHERE id = ?', [suratId]);
  const sd = typeof surat.data === 'string' ? JSON.parse(surat.data) : surat.data;
  assert.equal(sd.format, 'SMPK');
  assert.equal(sd.cara_kematian, 'Wajar (sakit)');
  // kedua kali → 409
  r = await call('sa', 'POST', '/smpk', { ...body, perempuan: { hamil_1th: 'TIDAK' } });
  assert.equal(r.status, 409);
  // detail & daftar
  r = await call('sa', 'GET', `/smpk/${id}`);
  assert.equal(r.status, 200);
  assert.equal(r.json.data.penyebab.length, 1);
  assert.equal(r.json.data.satusehat.terkunci, false);
  r = await call('sa', 'GET', `/smpk?q=${encodeURIComponent(`UJI B2 SMPK ${T}`)}`);
  assert.equal(r.json.data.length, 1);
  // koreksi (belum terkirim) — tambah baris b
  r = await call('sa', 'PUT', `/smpk/${id}`, { ...body, perempuan: { hamil_1th: 'TIDAK' }, penyebab: [...body.penyebab, { baris: 'b', teks: 'PPOK', icd10_kode: ref.icd.kode, interval_teks: 'beberapa tahun' }] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  // surat SMPK tidak boleh diubah lewat /surat
  r = await call('sa', 'PATCH', `/surat/${suratId}`, { tanggal: '2026-11-17' });
  assert.equal(r.status, 409);
  r = await call('sa', 'GET', `/surat/${suratId}`);
  assert.equal(r.json.data.smpk_id, id);
  // NIK sementara: pasien ber-NIK → 400
  r = await call('sa', 'POST', `/smpk/${id}/nik-sementara`);
  assert.equal(r.status, 400);
  // antrean fase SMPK dibuat
  const a = await queryOne("SELECT status FROM satusehat_antrian WHERE kunjungan_id = ? AND resource = 'SMPK'", [kid]);
  assert.ok(a, 'baris antrean SMPK');
  // pemuat data → builder fase SMPK (tanpa jaringan)
  await query('UPDATE pasien SET ihs_number = ? WHERE id = ?', [`PUJI${T}`, pasien]);
  await query('UPDATE nakes SET ihs_id = COALESCE(ihs_id, ?) WHERE id = ?', [`NUJI${T}`, ref.dokter.id]);
  const { loadKunjunganData } = await import('../src/modules/satusehat/satusehat.data.js');
  const data = await loadKunjunganData(kid);
  assert.equal(data.useCase.smpk.penyebab.length, 2);
  const b = PHASES.SMPK({ ...data, useCase: { ...data.useCase, aktif: { ...data.useCase.aktif, SMPK: true } } }, { orgId: '100025589', sent: new Set(), sentIds: new Map(), encounterId: 'ENC-UJI' });
  assert.deepEqual(b.missing, []);
  assert.equal(resources(b).filter((x) => x.code?.coding?.[0]?.code === '79378-6').length, 2);
  assert.equal(byCode(b, 'TK000263').valueCodeableConcept.coding[0].code, '373067005');
  await query("UPDATE nakes SET ihs_id = NULL WHERE id = ? AND ihs_id = ?", [ref.dokter.id, `NUJI${T}`]);
});

test('API registri KJSU: kandidat otomatis, simpan, ajukan, verifikasi, ekspor', opts, async () => {
  await persiapan();
  const pasien = await buatPasien('STROKE', 'L', '1960-01-01');
  const kid = await buatKunjungan(pasien);
  const dx = await query("INSERT INTO diagnosa (kunjungan_id, icd10_kode, tipe) VALUES (?, ?, 'PRIMER')", [kid, ref.stroke.kode]);
  // pindai → kandidat
  let r = await call('sa', 'POST', '/registri-kjsu/pindai', { dari: '2026-11-16', sampai: '2026-11-16' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const kasus = await queryOne("SELECT id, status, jenis FROM registri_kjsu_kasus WHERE pasien_id = ? AND jenis = 'STROKE'", [pasien]);
  assert.equal(kasus.status, 'KANDIDAT');
  // manual ganda → 409; ICD di luar kriteria → 422
  r = await call('sa', 'POST', '/registri-kjsu', { kunjungan_id: kid, jenis: 'STROKE', icd10_kode: ref.stroke.kode });
  assert.equal(r.status, 409);
  r = await call('sa', 'POST', '/registri-kjsu', { kunjungan_id: kid, jenis: 'KANKER', icd10_kode: ref.stroke.kode });
  assert.equal(r.status, 422);
  // izin
  r = await call('tanpa', 'GET', '/registri-kjsu');
  assert.equal(r.status, 403);
  // simpan: NIHSS 50 → 422
  r = await call('sa', 'PUT', `/registri-kjsu/${kasus.id}`, { data: { nihss_masuk: 50 } });
  assert.equal(r.status, 422);
  // ajukan sebelum lengkap → 422
  r = await call('sa', 'PUT', `/registri-kjsu/${kasus.id}`, { data: { waktu_tiba: '2026-11-16 07:00' } });
  assert.equal(r.status, 200);
  r = await call('sa', 'POST', `/registri-kjsu/${kasus.id}/ajukan`);
  assert.equal(r.status, 422);
  r = await call('sa', 'PUT', `/registri-kjsu/${kasus.id}`, { data: { waktu_onset: '2026-11-16 05:30', waktu_tiba: '2026-11-16 07:00', jenis_stroke: 'ISKEMIK', nihss_masuk: 9, mrs_pra: 0, disfagia: 'NORMAL', trombolisis: true, agen_trombolitik: 'ALTEPLASE', waktu_trombolisis: '2026-11-16 07:45' } });
  assert.equal(r.status, 200);
  r = await call('sa', 'POST', `/registri-kjsu/${kasus.id}/ajukan`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  // registrar = verifikator → 403
  r = await call('sa', 'POST', `/registri-kjsu/${kasus.id}/verifikasi`, { setuju: true });
  assert.equal(r.status, 403);
  // kembalikan tanpa alasan → 422
  r = await call('dokter', 'POST', `/registri-kjsu/${kasus.id}/verifikasi`, { setuju: false });
  assert.equal(r.status, 422);
  r = await call('dokter', 'POST', `/registri-kjsu/${kasus.id}/verifikasi`, { setuju: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.status, 'TERVERIFIKASI');
  r = await call('sa', 'PUT', `/registri-kjsu/${kasus.id}`, { data: {} });
  assert.equal(r.status, 409);
  r = await call('sa', 'GET', `/registri-kjsu/${kasus.id}`);
  assert.equal(r.json.data.indikator.pintu_ke_jarum, 45);
  assert.ok(await queryOne("SELECT id FROM satusehat_antrian WHERE kunjungan_id = ? AND resource = 'REGISTRI'", [kid]));
  r = await call('sa', 'GET', '/registri-kjsu/ekspor?jenis=STROKE&dari=2026-11-01&sampai=2026-11-30&format=csv');
  assert.equal(r.status, 200);
  assert.match(r.ct, /text\/csv/);
  r = await call('sa', 'GET', '/registri-kjsu/ekspor?jenis=X');
  assert.equal(r.status, 422);
  await query('DELETE FROM registri_kjsu_kasus WHERE pasien_id = ?', [pasien]);
  await query('DELETE FROM diagnosa WHERE id = ?', [dx.insertId]);
});

test('API akta kelahiran & sakelar use case', opts, async () => {
  await persiapan();
  const ibu = await buatPasien('IBU', 'P', '1995-02-02', '3201014202950002');
  const kid = await buatKunjungan(ibu);
  const l = await query("INSERT INTO kia_kelahiran (kunjungan_id, ibu_pasien_id, urutan, jumlah_bayi, waktu_lahir, jenis_kelamin, status_lahir, berat_lahir_gram, usia_gestasi_minggu) VALUES (?, ?, 1, 1, '2026-11-16 08:00:00', 'L', 'HIDUP', 3100, 39)", [kid, ibu]);
  let r = await call('sa', 'GET', `/kia/kelahiran/${l.insertId}/akta`);
  assert.equal(r.status, 200);
  assert.equal(r.json.data.prafill.pihak.ibu.nik, '3201014202950002');
  r = await call('sa', 'PUT', `/kia/kelahiran/${l.insertId}/akta`, { status: 'DRAF', pihak: { ibu: { nik: '123', nama: 'x' } } });
  assert.equal(r.status, 422);
  r = await call('sa', 'PUT', `/kia/kelahiran/${l.insertId}/akta`, { status: 'DRAF', pihak: { ibu: { nik: '3201014202950002', nama: 'Ibu' }, saksi: [] }, golongan_darah: 'A', rhesus: 'POS', anak_ke: 1 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await call('sa', 'PUT', `/kia/kelahiran/${l.insertId}/akta`, { status: 'SIAP', pihak: { ibu: { nik: '3201014202950002', nama: 'Ibu' } } });
  assert.equal(r.status, 422); // bayi belum terdaftar sebagai pasien
  r = await call('sa', 'GET', '/kia/kelahiran-akta?status=DRAF&dari=2026-11-01&sampai=2026-11-30');
  assert.ok(r.json.data.some((x) => x.id === l.insertId));
  r = await call('sa', 'PUT', '/satusehat-usecase/TIDAK_ADA', { aktif: true });
  assert.equal(r.status, 404);
  const awal = await queryOne("SELECT aktif FROM satusehat_usecase WHERE kode = 'KELAHIRAN'");
  r = await call('sa', 'PUT', '/satusehat-usecase/KELAHIRAN', { aktif: !Number(awal.aktif) });
  assert.equal(r.status, 200);
  await query("UPDATE satusehat_usecase SET aktif = ? WHERE kode = 'KELAHIRAN'", [awal.aktif]);
  r = await call('tanpa', 'PUT', '/satusehat-usecase/KELAHIRAN', { aktif: true });
  assert.equal(r.status, 403);
  r = await call('sa', 'GET', '/satusehat-usecase');
  // 11 use case paket B2 + ANC_PNC & BBL (fase KIA_LANJUT, migrasi 810).
  assert.equal(r.json.data.usecase.length, 13);
  assert.ok(r.json.data.usecase.some((u) => u.kode === 'ANC_PNC' && u.fase === 'KIA_LANJUT' && u.aktif === false));
  await query('DELETE FROM kia_kelahiran WHERE id = ?', [l.insertId]);
});

after(async () => {
  if (dbOk && siap) {
    const hapus = (sql, p) => query(sql, p).catch((e) => console.error('[bersih]', e.message));
    if (ids.kunjungan.length) {
      await hapus('DELETE sp FROM smpk_penyebab sp JOIN smpk s ON s.id = sp.smpk_id WHERE s.kunjungan_id IN (?)', [ids.kunjungan]);
      await hapus('DELETE FROM smpk WHERE kunjungan_id IN (?)', [ids.kunjungan]);
      await hapus('DELETE FROM surat WHERE kunjungan_id IN (?)', [ids.kunjungan]);
      await hapus('DELETE FROM satusehat_resource WHERE kunjungan_id IN (?)', [ids.kunjungan]);
      await hapus('DELETE FROM satusehat_antrian WHERE kunjungan_id IN (?)', [ids.kunjungan]);
      await hapus('DELETE FROM registri_kjsu_kasus WHERE kunjungan_id IN (?)', [ids.kunjungan]);
      await hapus('DELETE FROM kia_kelahiran WHERE kunjungan_id IN (?)', [ids.kunjungan]);
      await hapus('DELETE FROM diagnosa WHERE kunjungan_id IN (?)', [ids.kunjungan]);
      await hapus('DELETE FROM akses_rm_log WHERE kunjungan_id IN (?)', [ids.kunjungan]);
      await hapus('DELETE FROM kunjungan WHERE id IN (?)', [ids.kunjungan]);
    }
    if (ids.pasien.length) {
      await hapus('DELETE FROM akses_rm_log WHERE pasien_id IN (?)', [ids.pasien]);
      await hapus('DELETE FROM pasien WHERE id IN (?)', [ids.pasien]);
    }
    if (ids.pengguna.length) {
      await hapus('DELETE FROM audit_log WHERE pengguna_id IN (?)', [ids.pengguna]);
      await hapus('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
    }
    if (ids.peran.length) await hapus('DELETE FROM peran WHERE id IN (?)', [ids.peran]);
  }
  server?.close();
  await pool.end();
});
