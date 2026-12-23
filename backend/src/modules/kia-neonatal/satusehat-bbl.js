/**
 * BUILDER SATUSEHAT — bayi baru lahir (fungsi MURNI, diuji di tests/kia-neonatal-satusehat.test.js).
 * Tidak terdaftar otomatis: modul satusehat (milik koordinator) memanggil buildBbl() dari fase KIA/BBL.
 *
 * Sumber: SATUSEHAT Playbook SHK v2.1 (ServiceRequest + Specimen darah kering; TSH LOINC 29575-8) dan
 * Playbook Neonatus (EpisodeOfCare 0–28 hari; vitamin K Procedure SNOMED 448883004; HB0 = Immunization KFA,
 * dikirim modul imunisasi — TIDAK dibuat di sini agar tidak ganda).
 *
 *   SHK  (per catatan kia_skrining_bbl jenis SHK yang sampelnya sudah diambil)
 *        ServiceRequest  code LOINC 29575-8, category SNOMED 108252007 Laboratory procedure, intent original-order
 *        Specimen        type SNOMED 440500007 Dried blood spot specimen, identifier = nomor kertas saring
 *        Observation     TSH (bila hasil & nilai ada) — category laboratory, valueQuantity m[IU]/L
 *   Vit K Procedure SNOMED 448883004 (completed / not-done + statusReason)
 *   KN   Observation pada Encounter kunjungan: BB 29463-7, PB 8302-2, LK 9843-4, suhu 8310-5, nadi 8867-4, napas 9279-1
 *
 * ASUMSI / BELUM DIVERIFIKASI DI SANDBOX:
 *   - URL ekstensi "transportedTime" Specimen SHK tidak ditulis di sini (tidak boleh dikarang): isi ctx.extTransportedTime
 *     dengan URL dari playbook SHK v2.1 → waktu kirim dikirim sebagai extension; tanpa itu waktu kirim masuk Specimen.note.
 *   - Lab jejaring tujuan: ctx.labOrgId (Organization ID SATUSEHAT lab rujukan) bila diketahui → ServiceRequest.performer;
 *     selain itu nama lab di ServiceRequest.note.
 *   - G6PD & CAH belum memiliki kode LOINC yang diverifikasi di daftar sumber → TIDAK dikirim (peringatan).
 *   - Display SNOMED 448883004 tidak dicantumkan (hanya code + text) sampai dicocokkan dengan terminologi SATUSEHAT.
 */
import { CS, SYS, fhirDateTime } from '../satusehat/fhir.util.js';
import { prasyaratDasar, ref, refEncounter, refNakes, refPasien } from '../satusehat/builders/fhir-dasar.js';
import { KAT_LAB, KAT_VITAL, cc, obs, pengumpul, qty } from '../satusehat/builders/usecase-dasar.js';

export const KODE_BBL = {
  srKategori: ['108252007', 'Laboratory procedure'],
  tshDbs: ['29575-8', 'Thyrotropin [Units/volume] in DBS'],
  spesimenDbs: ['440500007', 'Dried blood spot specimen'],
  vitK: '448883004',
  kategoriTerapi: ['277132007', 'Therapeutic procedure'],
};
const INTERP = 'http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation';
const interpretasi = (hasil) =>
  hasil === 'NORMAL' ? cc(INTERP, 'N', 'Normal') : hasil === 'TIDAK_NORMAL' ? cc(INTERP, 'A', 'Abnormal') : null;
const TERLAKSANA = ['SAMPEL_DIAMBIL', 'DIKIRIM', 'HASIL_ADA'];
const petugas = (ihs, nama) => refNakes(ihs ? { ihs, nama } : null);

/** ServiceRequest SHK (fungsi murni). */
export function srShk(s, { orgId, subject, encounter, labOrgId }) {
  const req = petugas(s.petugas_ihs, s.petugas_nama);
  const note = [s.lab_tujuan && `Laboratorium tujuan: ${s.lab_tujuan}`, s.percobaan_ke > 1 && `Pengambilan ke-${s.percobaan_ke}`].filter(Boolean).join('; ');
  return {
    resourceType: 'ServiceRequest',
    identifier: [{ system: SYS.servicerequest(orgId), value: `SHK-${s.id}` }],
    status: s.status === 'HASIL_ADA' ? 'completed' : 'active',
    intent: 'original-order',
    priority: 'routine',
    category: [cc(CS.snomed, ...KODE_BBL.srKategori)],
    code: { ...cc(CS.loinc, ...KODE_BBL.tshDbs), text: 'Skrining Hipotiroid Kongenital (SHK)' },
    subject,
    encounter,
    occurrenceDateTime: fhirDateTime(s.waktu_pengambilan),
    authoredOn: fhirDateTime(s.created_at ?? s.waktu_pengambilan),
    ...(req ? { requester: req } : { requester: ref('Organization', orgId) }),
    // performer WAJIB (RuleNumber 10377, uji sandbox): lab jejaring bila diketahui, selain itu RS pengambil sampel.
    performer: [ref('Organization', labOrgId || orgId)],
    reasonCode: [{ text: 'Skrining bayi baru lahir (KMK HK.01.07/MENKES/84/2026)' }],
    ...(note ? { note: [{ text: note }] } : {}),
  };
}

/** Specimen darah kering (kertas saring) SHK (fungsi murni). */
export function specimenShk(s, { orgId, subject, srRef, extTransportedTime }) {
  const kirim = fhirDateTime(s.waktu_kirim);
  const col = petugas(s.petugas_ihs, s.petugas_nama);
  return {
    resourceType: 'Specimen',
    identifier: [{ system: SYS.specimen(orgId), value: String(s.no_spesimen ?? `SHK-${s.id}`), assigner: ref('Organization', orgId) }],
    status: 'available',
    type: cc(CS.snomed, ...KODE_BBL.spesimenDbs),
    subject,
    request: [srRef],
    collection: { collectedDateTime: fhirDateTime(s.waktu_pengambilan), ...(col ? { collector: col } : {}) },
    ...(kirim && extTransportedTime ? { extension: [{ url: extTransportedTime, valueDateTime: kirim }] } : {}),
    ...(kirim && !extTransportedTime ? { note: [{ text: `Dikirim ${kirim}${s.lab_tujuan ? ` ke ${s.lab_tujuan}` : ''}` }] } : {}),
  };
}

/** Procedure vitamin K1 (fungsi murni). */
export function procedureVitK(e, { subject, encounter }) {
  const done = e.vitk_status === 'YA';
  const pelaku = petugas(e.vitk_petugas_ihs, e.vitk_petugas_nama);
  const catatan = done ? [e.vitk_dosis_mg != null && `${Number(e.vitk_dosis_mg)} mg`, e.vitk_rute === 'IM' ? 'intramuskular' : e.vitk_rute === 'ORAL' ? 'oral' : null].filter(Boolean).join(' ') : null;
  return {
    resourceType: 'Procedure',
    status: done ? 'completed' : 'not-done',
    category: cc(CS.snomed, ...KODE_BBL.kategoriTerapi),
    code: { coding: [{ system: CS.snomed, code: KODE_BBL.vitK }], text: 'Pemberian vitamin K1 profilaksis bayi baru lahir' },
    subject,
    encounter,
    ...(done ? { performedDateTime: fhirDateTime(e.vitk_waktu) } : {}),
    ...(!done && e.vitk_alasan_tidak ? { statusReason: { text: String(e.vitk_alasan_tidak) } } : {}),
    ...(pelaku ? { performer: [{ actor: pelaku }] } : {}),
    ...(catatan ? { note: [{ text: catatan }] } : {}),
  };
}

const KN_OBS = [
  ['bb_gram', '29463-7', 'Body weight', 'g', KAT_VITAL],
  ['pb_cm', '8302-2', 'Body height', 'cm', KAT_VITAL],
  ['lk_cm', '9843-4', 'Head Occipital-frontal circumference', 'cm', KAT_VITAL],
  ['suhu_c', '8310-5', 'Body temperature', 'Cel', KAT_VITAL],
  ['nadi', '8867-4', 'Heart rate', '/min', KAT_VITAL],
  ['napas', '9279-1', 'Respiratory rate', '/min', KAT_VITAL],
];

/**
 * Bundle transaksi SATUSEHAT BBL untuk SATU kunjungan.
 * @param {{ pasien:{ihs:string,nama:string}, esensial?:object|null, skrining?:object[], kn?:object[] }} data
 *        baris dari bbl.service.js#dataSatusehatBbl + IHS pasien/nakes (kolom *_ihs)
 * @param {{ orgId:string, encounterId:string, sent?:Set, sentIds?:Map, labOrgId?:string, extTransportedTime?:string }} ctx
 * @returns {{ bundle: object|null, meta: object[], warnings: string[], missing: string[] }}
 */
export function buildBbl(data, ctx) {
  const missing = [];
  const warnings = [];
  const shk = (data.skrining ?? []).filter((s) => s.jenis === 'SHK' && TERLAKSANA.includes(s.status) && s.waktu_pengambilan);
  const vitK = data.esensial?.vitk_status ? data.esensial : null;
  const kn = data.kn ?? [];
  if (!shk.length && !vitK && !kn.length) return { bundle: null, meta: [], warnings, missing };
  prasyaratDasar(data, ctx, missing);
  const encounter = refEncounter(ctx, missing);
  if (missing.length) return { bundle: null, meta: [], warnings, missing };
  const c = pengumpul(ctx, data);
  const subject = refPasien(data);

  for (const s of shk) {
    if (!s.no_spesimen) warnings.push(`SHK #${s.id}: nomor kertas saring kosong — identifier Specimen memakai nomor internal`);
    const sr = c.add('kia_bbl_shk', s.id, srShk(s, { orgId: ctx.orgId, subject, encounter, labOrgId: ctx.labOrgId }));
    const sp = c.add('kia_bbl_shk', s.id, specimenShk(s, { orgId: ctx.orgId, subject, srRef: sr, extTransportedTime: ctx.extTransportedTime }));
    if (s.status === 'HASIL_ADA' && s.nilai !== null && s.nilai !== undefined) {
      c.add('kia_bbl_shk_tsh', s.id, {
        ...obs({
          category: KAT_LAB,
          code: cc(CS.loinc, ...KODE_BBL.tshDbs),
          subject,
          encounter,
          performer: [petugas(s.petugas_ihs, s.petugas_nama)],
          effective: fhirDateTime(s.waktu_pengambilan),
          issued: fhirDateTime(s.waktu_hasil),
          interpretation: interpretasi(s.hasil),
          value: { valueQuantity: qty(s.nilai, 'mIU/L', 'm[IU]/L') },
        }),
        specimen: sp,
        basedOn: [sr],
      });
    }
  }
  for (const s of data.skrining ?? []) {
    if (['G6PD', 'CAH'].includes(s.jenis) && TERLAKSANA.includes(s.status)) warnings.push(`Skrining ${s.jenis} #${s.id}: kode LOINC belum diverifikasi — tidak dikirim ke SATUSEHAT`);
  }
  if (vitK) c.add('kia_bbl_vitk', vitK.pasien_id ?? vitK.id, procedureVitK(vitK, { subject, encounter }));
  for (const k of kn) {
    const performer = [petugas(k.petugas_ihs, k.petugas_nama)];
    for (const [kol, code, display, unit, kat] of KN_OBS) {
      if (k[kol] === null || k[kol] === undefined || k[kol] === '') continue;
      c.add(`kia_kn_${kol}`, k.id, obs({ category: kat, code: cc(CS.loinc, code, display), subject, encounter, performer, effective: fhirDateTime(k.waktu), note: `Kunjungan neonatal KN${k.kn_ke}`, value: { valueQuantity: qty(k[kol], unit) } }));
    }
  }
  return c.hasil(warnings, []);
}
