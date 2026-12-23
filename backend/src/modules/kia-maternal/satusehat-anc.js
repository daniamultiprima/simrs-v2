/**
 * BUILDER SATUSEHAT ANC & PNC (nifas) — fungsi MURNI, diuji di tests/kia-maternal-satusehat.test.js.
 * BELUM didaftarkan ke modules/satusehat (berkas bersama); lihat laporan pemasangan.
 *
 * Sumber: playbook SATUSEHAT "Antenatal Care (ANC)" & "Postnatal Care (PNC)"
 *   https://satusehat.kemkes.go.id/platform/docs/id/interoperability/anc/  ·  .../pnc/  (dibaca 2026-11-26)
 *
 * ANC
 *   EpisodeOfCare  type ANC (episodeofcare-type), period.start = HPHT, end = tanggal persalinan/abortus,
 *                  identifier http://sys-ids.kemkes.go.id/episode-of-care/{org}.
 *   Encounter.identifier  system http://terminology.kemkes.go.id/CodeSystem/episodeofcare/ANC,
 *                  value K1M (K1 murni, TM1) / K1A (K1 akses) / K2..K6.
 *   Observation (kunjungan pertama episode): Gravida 11996-6 · Partus 11977-6 · Abortus 69043-8
 *                  (valueInteger) · HPHT 8665-2 · HPL 11778-8 (valueDateTime) · TB 8302-2 ·
 *                  BB sebelum hamil 56077-1.
 *   Observation (setiap kunjungan): usia kehamilan 18185-9 (wk) · trimester 32418-6 (valueInteger) ·
 *                  BB 29463-7 · TD 8480-6 / 8462-4 · LiLA SNOMED 284473002 (+interpretasi KEK OI000018
 *                  < 23 cm, risiko KEK OI000035 23–<23,5 cm, N ≥ 23,5) · TFU 11881-0 · DJJ 55283-6 ·
 *                  presentasi 72155-5 (SNOMED 1209182005 / 6096002 / 288203005) · Hb 718-7 ·
 *                  golongan darah 883-9.
 *                  Kode kustom playbook (anc-custom-codes ANC.B6.DE24 dst.) ikut sebagai coding kedua.
 *   Immunization   Td: vaccineCode KFA VG139 "Td", protocolApplied.doseNumberPositiveInt 1–5 (T1–T5),
 *                  reasonCode IM-WUS; T0 → status not-done; status hasil skrining (tanpa pemberian) →
 *                  primarySource false + reportOrigin recall.
 * PNC
 *   EpisodeOfCare  type PNC "Postnatal Care".
 *   Encounter.identifier  system http://terminology.kemkes.go.id/CodeSystem/episodeofcare/puerperium, KF1–KF4.
 *   Observation    TD 8480-6/8462-4 · nadi 8867-4 · suhu 8310-5 · volume perdarahan 81661-1 (mL) ·
 *                  warna lokia SNOMED 249214003 (rubra 278072004, serosa 449828001, alba 449827006) ·
 *                  bau lokia 249215002 (valueBoolean).
 *   Condition      perdarahan pervaginam SNOMED 289530006 (playbook: dikirim sebagai Condition).
 *
 * TIDAK dikirim (kode/value set tidak terbaca di playbook atau butuh data yang tidak dicatat; peringatan):
 *   skor KSPR & faktor risiko, protein urin/gula darah/HIV/sifilis/HBsAg isian manual (dikirim lewat fase
 *   LAB bila diperiksa di laboratorium RS), skrining jiwa, konseling, TTD, lokia sanguinolenta/purulenta,
 *   produksi ASI (OC000017 — pemetaan OV000016–18 belum dipastikan), vitamin A, KB pascasalin, EPDS.
 *
 * ASUMSI (verifikasi di sandbox sebelum produksi):
 *  (1) System kode kustom = http://terminology.kemkes.go.id/CodeSystem/anc-custom-codes untuk semua ANC.*.
 *  (2) EpisodeOfCare.type ANC memakai system http://terminology.kemkes.go.id/CodeSystem/episodeofcare-type
 *      (sama dengan builder registri; halaman PNC menulis "https://" — diseragamkan ke http).
 *  (3) Immunization Td hasil ANC tidak membawa lotNumber (nomor batch tidak dicatat di form ANC) — bila
 *      Td diberikan & dicatat juga di modul Imunisasi, JANGAN kirim dua kali (pilih satu sumber).
 */
import { CS, fhirDate, fhirDateTime } from '../satusehat/fhir.util.js';
import { KAT_EXAM, KAT_LAB, KAT_SURVEY, KAT_VITAL, cc, obs, qty } from '../satusehat/builders/usecase-dasar.js';
import { hphtDariHpl, kodeKunjunganAnc } from './maternal.rules.js';

export const SYS_EOC_TYPE = 'http://terminology.kemkes.go.id/CodeSystem/episodeofcare-type';
export const SYS_ANC_KUNJUNGAN = 'http://terminology.kemkes.go.id/CodeSystem/episodeofcare/ANC';
export const SYS_PNC_KUNJUNGAN = 'http://terminology.kemkes.go.id/CodeSystem/episodeofcare/puerperium';
export const SYS_ANC_KUSTOM = 'http://terminology.kemkes.go.id/CodeSystem/anc-custom-codes';
const SYS_INTERP = 'http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation';
const KCT = 'http://terminology.kemkes.go.id/CodeSystem/clinical-term';
export const KFA_TD = { code: 'VG139', display: 'Td' };

/** CodeableConcept dua coding: kode baku + kode kustom playbook ANC. */
// Kode kustom playbook (ANC.B6.DE24 dst.) TIDAK ikut dikirim: sandbox SATUSEHAT menolaknya
// ("Code not found ... anc-custom-codes", RuleNumber 10010, uji 26-11-2026) — kode utama LOINC/SNOMED sudah cukup.
// Argumen `kustom` tetap disimpan sebagai dokumentasi pemetaan data element WHO DAK.
// eslint-disable-next-line no-unused-vars
const kode = (system, code, display, kustom, kustomDisplay) => ({ coding: [{ system, code, display }] });
const angka = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

export const PRESENTASI_SNOMED = {
  KEPALA: ['1209182005', 'Cephalic fetal presentation'],
  BOKONG: ['6096002', 'Breech presentation'],
  LINTANG: ['288203005', 'Transverse/oblique lie'],
};
const GOLDAR = { A: ['LA19710-5', 'Group A'], B: ['LA19709-7', 'Group B'], O: ['LA19708-9', 'Group O'], AB: ['LA28449-9', 'Group AB'] };
export const LOKIA_SNOMED = { RUBRA: ['278072004', 'Lochia rubra'], SEROSA: ['449828001', 'Lochia serosa'], ALBA: ['449827006', 'Lochia alba'] };

/** Interpretasi LiLA menurut playbook ANC. */
export function interpretasiLila(cm) {
  const v = angka(cm);
  if (v === null) return null;
  if (v < 23) return cc(KCT, 'OI000018', 'Kurang Energi Kronis (KEK)');
  if (v < 23.5) return cc(KCT, 'OI000035', 'Risiko Kurang Energi Kronis (KEK)');
  return cc(SYS_INTERP, 'N', 'Normal');
}

/** Encounter.identifier kunjungan ANC (K1M/K1A/K2..K6). */
export const identifierKunjunganAnc = (ke, tm) => ({ system: SYS_ANC_KUNJUNGAN, value: kodeKunjunganAnc(ke, tm) });
/** Encounter.identifier kunjungan nifas (KF1–KF4). */
export const identifierKunjunganPnc = (ke) => ({ system: SYS_PNC_KUNJUNGAN, value: `KF${Number(ke)}` });

/**
 * EpisodeOfCare ANC/PNC satu kehamilan.
 * Aturan SATUSEHAT (uji sandbox 26-11-2026):
 *   - period/statusHistory wajib dateTime lengkap (RuleNumber 10404/10406 menolak tanggal saja);
 *   - EpisodeOfCare TIDAK boleh dibuat langsung berstatus "finished" → POST selalu "active";
 *     penutupan dikirim kemudian sebagai PUT (parameter `id` = ID EpisodeOfCare yang sudah ada).
 * @param {{ kehamilan: object, jenis?: 'ANC'|'PNC', orgId: string, patient: object, careManager?: object|null, id?: string|null }} p
 */
export function episodeOfCare({ kehamilan: k, jenis = 'ANC', orgId, patient, careManager = null, id = null }) {
  const anc = jenis === 'ANC';
  const selesai = k.status !== 'AKTIF' && k.tanggal_selesai;
  const mulai = anc ? fhirDateTime(fhirDate(k.hpht ?? hphtDariHpl(k.hpl))) : fhirDateTime(k.waktu_persalinan ?? k.tanggal_selesai);
  // ANC: HPHT → persalinan/abortus. PNC: persalinan → 42 hari (akhir diisi pemanggil bila nifas selesai).
  const akhirRaw = anc ? (selesai ? k.waktu_persalinan ?? k.tanggal_selesai : null) : k.pnc_selesai ?? null;
  // Penutupan hanya lewat PUT (id sudah ada); POST baru selalu "active".
  const akhir = id && akhirRaw ? fhirDateTime(akhirRaw) : null;
  const status = akhir ? 'finished' : 'active';
  return {
    resourceType: 'EpisodeOfCare',
    ...(id ? { id } : {}),
    identifier: [{ system: `http://sys-ids.kemkes.go.id/episode-of-care/${orgId}`, value: `${jenis}-${k.id}` }],
    status,
    statusHistory: [{ status: 'active', period: { start: mulai, ...(akhir ? { end: akhir } : {}) } }, ...(akhir ? [{ status: 'finished', period: { start: akhir } }] : [])],
    type: [cc(SYS_EOC_TYPE, jenis, anc ? 'Antenatal Care' : 'Postnatal Care')],
    patient,
    managingOrganization: { reference: `Organization/${orgId}` },
    period: { start: mulai, ...(akhir ? { end: akhir } : {}) },
    ...(careManager ? { careManager } : {}),
  };
}

/** Kehamilan sudah ditutup (persalinan/abortus) → EpisodeOfCare ANC perlu di-PUT "finished". */
export const ancPerluDitutup = (k) => Boolean(k && k.status !== 'AKTIF' && (k.tanggal_selesai || k.waktu_persalinan));

/**
 * Observation ANC satu kunjungan.
 * @param {{ anc: object, kehamilan: object, subject: object, encounter: object, performer?: object|null, pertama?: boolean, waktu?: string }} p
 *   pertama = kunjungan pertama episode yang dikirim (G/P/A, HPHT, HPL, TB, BB pra-hamil ikut).
 * @returns {{ resources: object[], warnings: string[] }}
 */
export function observasiAnc({ anc: a, kehamilan: k, subject, encounter, performer = null, pertama = false, waktu }) {
  const effective = fhirDateTime(waktu ?? a.waktu ?? a.tanggal);
  const dasar = { subject, encounter, effective, performer: [performer] };
  const out = [];
  const warnings = [];
  const add = (o) => out.push(obs({ ...dasar, ...o }));
  if (pertama) {
    for (const [f, code, display, kustom] of [['gravida', '11996-6', '[#] Pregnancies', 'ANC.B6.DE24'], ['partus', '11977-6', '[#] Parity', 'ANC.B6.DE32'], ['abortus', '69043-8', 'Other pregnancy outcomes #', 'ANC.B6.DE25']]) {
      if (angka(k[f]) !== null) add({ category: KAT_SURVEY, code: kode(CS.loinc, code, display, kustom), value: { valueInteger: Math.trunc(Number(k[f])) } });
    }
    if (k.hpht) add({ category: KAT_SURVEY, code: kode(CS.loinc, '8665-2', 'Last menstrual period start date', 'ANC.B6.DE14'), value: { valueDateTime: fhirDateTime(fhirDate(k.hpht)) } }); // dateTime lengkap (RuleNumber 10429)
    if (k.hpl) add({ category: KAT_SURVEY, code: kode(CS.loinc, '11778-8', 'Delivery date Estimated', 'ANC.B6.DE22'), value: { valueDateTime: fhirDateTime(fhirDate(k.hpl)) } });
    if (angka(k.tb_cm) !== null) add({ category: KAT_VITAL, code: kode(CS.loinc, '8302-2', 'Body height', 'ANC.B8.DE1'), value: { valueQuantity: qty(k.tb_cm, 'cm') } });
    if (angka(k.bb_sebelum_hamil) !== null) add({ category: KAT_VITAL, code: kode(CS.loinc, '56077-1', 'Body weight --pre current pregnancy', 'ANC.B8.DE2'), value: { valueQuantity: qty(k.bb_sebelum_hamil, 'kg') } });
  }
  if (angka(a.usia_kehamilan_minggu) !== null) {
    const uk = Number(a.usia_kehamilan_minggu) + (Number(a.usia_kehamilan_hari) || 0) / 7;
    add({ category: KAT_SURVEY, code: kode(CS.loinc, '18185-9', 'Gestational age', 'ANC.B6.DE17'), value: { valueQuantity: qty(Math.round(uk * 10) / 10, 'wk') } });
  }
  if (angka(a.trimester) !== null) add({ category: KAT_SURVEY, code: kode(CS.loinc, '32418-6', 'Obstetric trimester Stated', 'ANC.SS.DE13', 'Trimester ke'), value: { valueInteger: Number(a.trimester) } });
  if (angka(a.bb_kg) !== null) add({ category: KAT_VITAL, code: cc(CS.loinc, '29463-7', 'Body weight'), value: { valueQuantity: qty(a.bb_kg, 'kg') } });
  if (angka(a.td_sistolik) !== null) add({ category: KAT_VITAL, code: kode(CS.loinc, '8480-6', 'Systolic blood pressure', 'ANC.B8.DE17'), value: { valueQuantity: qty(a.td_sistolik, 'mm[Hg]') } });
  if (angka(a.td_diastolik) !== null) add({ category: KAT_VITAL, code: kode(CS.loinc, '8462-4', 'Diastolic blood pressure', 'ANC.B8.DE19'), value: { valueQuantity: qty(a.td_diastolik, 'mm[Hg]') } });
  if (angka(a.lila_cm) !== null) add({ category: KAT_EXAM, code: kode(CS.snomed, '284473002', 'Mid upper arm circumference', 'ANC.SS.DE3'), value: { valueQuantity: qty(a.lila_cm, 'cm') }, interpretation: interpretasiLila(a.lila_cm) });
  if (angka(a.tfu_cm) !== null) add({ category: KAT_EXAM, code: kode(CS.loinc, '11881-0', 'Uterus Fundal height Tape measure', 'ANC.B8.DE105'), value: { valueQuantity: qty(a.tfu_cm, 'cm') } });
  if (angka(a.djj) !== null) add({ category: KAT_EXAM, code: kode(CS.loinc, '55283-6', 'Fetal Heart rate', 'ANC.B8.DE107'), value: { valueQuantity: qty(a.djj, '{beats}/min') } });
  const pres = PRESENTASI_SNOMED[a.presentasi];
  if (pres) add({ category: KAT_EXAM, code: kode(CS.loinc, '72155-5', 'Position in womb Fetus [RHEA]', 'ANC.B8.DE111', 'Fetal presentation'), value: { valueCodeableConcept: cc(CS.snomed, pres[0], pres[1]) } });
  if (angka(a.hb) !== null) add({ category: KAT_LAB, code: kode(CS.loinc, '718-7', 'Hemoglobin [Mass/volume] in Blood', 'ANC.B9.DE175'), value: { valueQuantity: qty(a.hb, 'g/dL') } });
  const gd = GOLDAR[a.golongan_darah];
  if (gd) add({ category: KAT_LAB, code: cc(CS.loinc, '883-9', 'ABO group [Type] in Blood'), value: { valueCodeableConcept: cc(CS.loinc, gd[0], gd[1]) } });
  const manual = ['protein_urin', 'gula_darah', 'hiv', 'sifilis', 'hbsag'].filter((f) => a[f] !== null && a[f] !== undefined && a[f] !== '');
  if (manual.length) warnings.push(`ANC${a.id ? ` #${a.id}` : ''}: hasil ${manual.join(', ')} isian manual tidak dikirim — kirim lewat fase LAB bila diperiksa di laboratorium RS`);
  if (pertama && k.kspr_skor !== undefined) warnings.push('Skor KSPR/faktor risiko tidak dikirim — pemetaan kode faktor risiko playbook ANC belum tersedia');
  if (a.skrining_jiwa_skor !== null && a.skrining_jiwa_skor !== undefined) warnings.push('Skrining kesehatan jiwa tidak dikirim (kode instrumen belum dipetakan)');
  return { resources: out, warnings };
}

/**
 * Immunization Td dari kunjungan ANC (null bila status/dosis tidak diisi).
 * @param {{ anc: object, patient: object, encounter: object, performer?: object|null, orgId?: string, waktu?: string }} p
 */
export function imunisasiTd({ anc: a, patient, encounter, performer = null, orgId, waktu, kfa = null }) {
  const dosis = a.td_diberikan ?? a.status_td ?? null;
  if (!dosis) return null;
  // vaccineCode WAJIB kode produk KFA berawalan 93 (RuleNumber 10103, uji sandbox) — dari master vaksin Td.
  if (!kfa?.code || !/^93\d{6}$/.test(kfa.code)) return null;
  const n = Number(String(dosis).slice(1));
  const diberi = Boolean(a.td_diberikan);
  const t = fhirDateTime(waktu ?? a.waktu ?? a.tanggal);
  const res = {
    resourceType: 'Immunization',
    status: n === 0 ? 'not-done' : 'completed',
    vaccineCode: { coding: [{ system: CS.kfa, code: kfa.code, display: kfa.display ?? KFA_TD.display }] },
    patient,
    encounter,
    ...(n === 0 ? { occurrenceString: 'Belum pernah imunisasi Td (T0)' } : { occurrenceDateTime: t }),
    recorded: t,
    primarySource: diberi,
    ...(!diberi && n > 0 ? { reportOrigin: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/immunization-origin', code: 'recall', display: 'Parent/Guardian/Patient Recall' }] } } : {}),
    reasonCode: [{ coding: [{ system: 'http://terminology.kemkes.go.id/CodeSystem/immunization-reason', code: 'IM-WUS', display: 'Imunisasi Program Rutin Lanjutan Wanita Usia Subur' }] }],
    ...(n > 0 ? { protocolApplied: [{ doseNumberPositiveInt: n }] } : {}),
    ...(diberi && performer
      ? { performer: [{ function: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v2-0443', code: 'AP', display: 'Administering Provider' }] }, actor: performer }] }
      : {}),
    ...(orgId && a.id ? { identifier: [{ system: `http://sys-ids.kemkes.go.id/immunization/${orgId}`, use: 'official', value: `ANC-TD-${a.id}` }] } : {}),
  };
  return res;
}

/**
 * Observation + Condition kunjungan nifas.
 * @returns {{ resources: object[], warnings: string[] }}
 */
export function observasiPnc({ nifas: n, subject, encounter, performer = null }) {
  const effective = fhirDateTime(n.waktu);
  const dasar = { subject, encounter, effective, performer: [performer] };
  const out = [];
  const warnings = [];
  const add = (o) => out.push(obs({ ...dasar, ...o }));
  if (angka(n.td_sistolik) !== null) add({ category: KAT_VITAL, code: cc(CS.loinc, '8480-6', 'Systolic blood pressure'), value: { valueQuantity: qty(n.td_sistolik, 'mm[Hg]') } });
  if (angka(n.td_diastolik) !== null) add({ category: KAT_VITAL, code: cc(CS.loinc, '8462-4', 'Diastolic blood pressure'), value: { valueQuantity: qty(n.td_diastolik, 'mm[Hg]') } });
  if (angka(n.nadi) !== null) add({ category: KAT_VITAL, code: cc(CS.loinc, '8867-4', 'Heart rate'), value: { valueQuantity: qty(n.nadi, 'beats/minute', '/min') } });
  if (angka(n.suhu) !== null) add({ category: KAT_VITAL, code: cc(CS.loinc, '8310-5', 'Body temperature'), value: { valueQuantity: qty(n.suhu, 'C', 'Cel') } });
  if (angka(n.perdarahan_ml) !== null) add({ category: KAT_EXAM, code: cc(CS.loinc, '81661-1', 'Blood Loss [Volume] Measured'), value: { valueQuantity: qty(n.perdarahan_ml, 'mL') } });
  const lok = LOKIA_SNOMED[n.lokia];
  if (lok) add({ category: KAT_EXAM, code: cc(CS.snomed, '249214003', 'Color of lochia'), value: { valueCodeableConcept: cc(CS.snomed, lok[0], lok[1]) } });
  else if (n.lokia) warnings.push(`Lokia ${String(n.lokia).toLowerCase()} tidak memiliki kode di playbook PNC — tidak dikirim`);
  if (n.lokia) add({ category: KAT_EXAM, code: cc(CS.snomed, '249215002', 'Odor of lochia'), value: { valueBoolean: Boolean(Number(n.lokia_berbau)) } });
  if (Number(n.perdarahan)) {
    out.push({
      resourceType: 'Condition',
      clinicalStatus: cc('http://terminology.hl7.org/CodeSystem/condition-clinical', 'active', 'Active'),
      category: [cc('http://terminology.hl7.org/CodeSystem/condition-category', 'encounter-diagnosis', 'Encounter Diagnosis')],
      code: cc(CS.snomed, '289530006', 'Vaginal bleeding'),
      subject,
      encounter,
      onsetDateTime: effective,
      recordedDate: effective,
    });
  }
  if (n.laktasi) warnings.push('Produksi ASI tidak dikirim (pemetaan OC000017/OV000016–18 belum dipastikan)');
  if (n.epds_skor !== null && n.epds_skor !== undefined) warnings.push('Skor EPDS tidak dikirim (kode belum dipetakan)');
  return { resources: out, warnings };
}
