/**
 * FASE PROGRAM — Tuberkulosis & HIV (N2-12) dari notifikasi surveilans SITB/SIHA yang SUDAH diverifikasi,
 * sehingga data yang diisi sekali di SIMRS tersalur ke SATUSEHAT (sumber SITB/SIHA nasional) dan
 * mengurangi entri ganda. Fungsi MURNI.
 *
 * Sumber (sandbox): Playbook Tuberkulosis v4.3 (5 Nov 2024) + Lampiran Terminologi TB; Playbook HIV Fase 1
 * v1.3 (15 Agu 2024). https://satusehat.kemkes.go.id/platform/docs/id/interoperability/{tuberkulosis,hiv}/
 *
 * TB (per kasus SITB, kunjungan diagnosis):
 *   EpisodeOfCare type episodeofcare-type TB-SO/TB-RO, identifier episode-of-care/{org}, diagnosis =
 *     Condition ICD-10 A15–A19 terkirim (role AD), statusHistory waitlist → active (kasus terkonfirmasi).
 *     Satu episode per pasien: kasus berikutnya merujuk episode yang sudah ada.
 *   QuestionnaireResponse Q0001 (1.1 kriteria terduga QRI000001/QRI000002, 1.2 prev-tb-treatment,
 *     1.4 lokasi anatomis SNOMED 154283005/423997002)
 *   Observation 55277-8 status HIV · 33248-6 status DM (SNOMED 10828004/260385009/261665006)
 *   Observation tipe diagnosis SNOMED 106229004 → tb-case-definition tb-bac / tb-clin
 *   CarePlan pengobatan (careplan-category TB-SO/RO; activity CP000006 Paduan OAT + CP000007/CP000009)
 *   CarePlan tindak lanjut TK000022 "Akan diobati/dirujuk" (performer = RS sendiri / faskes rujukan)
 * HIV (per kasus SIHA jenis HIV):
 *   Observation TK000034 Kelompok Populasi (component SNOMED/Kemkes = true)
 *   EpisodeOfCare type HIV (system http://terminology.kemkes.go.id) status waitlist bila hasil REAKTIF.
 *
 * ASUMSI / BATASAN (laporan): episode TB dikirim langsung "active" dengan statusHistory waitlist→active
 * (formulir SITB SIMRS diisi setelah diagnosis tegak; alur resmi POST waitlist lalu PATCH active butuh
 * dua langkah terpisah); system episodeofcare-type memakai http:// (mayoritas playbook; TB menulis https://);
 * Observation tipe diagnosis memakai 106229004 sebagai category (persis playbook) & code; Encounter.episodeOfCare
 * belum ditautkan (butuh PUT Encounter); TCM/BTA tidak dikirim dari formulir SITB (perlu Specimen & kode
 * unik TCM) — hasil lab ber-LOINC dikirim fase LAB; data PDP/ARV/CD4/stadium tidak punya target di HIV Fase 1.
 */
import { CS, fhirDate, fhirDateTime } from '../fhir.util.js';
import { kunci, prasyaratDasar, ref, refEncounter, refNakes, refPasien } from './fhir-dasar.js';
import { KAT_SURVEY, KCT, aktif, cc, hasilKosong, obs, pengumpul } from './usecase-dasar.js';

const KT = CS.kemkes;
const EOC_TYPE = 'http://terminology.kemkes.go.id/CodeSystem/episodeofcare-type';
const CP_CAT = 'http://terminology.kemkes.go.id/CodeSystem/careplan-category';
const PREV = 'http://terminology.kemkes.go.id/CodeSystem/prev-tb-treatment';
const STATUS_POS = {
  POSITIF: { system: CS.snomed, code: '10828004', display: 'Positive' },
  YA: { system: CS.snomed, code: '10828004', display: 'Positive' },
  NEGATIF: { system: CS.snomed, code: '260385009', display: 'Negative' },
  TIDAK: { system: CS.snomed, code: '260385009', display: 'Negative' },
  TIDAK_DIKETAHUI: { system: CS.snomed, code: '261665006', display: 'Unknown' },
};
export const RIWAYAT_TB = {
  BARU: ['new', 'Kasus Baru'],
  KAMBUH: ['relapse', 'Kasus Kambuh'],
  GAGAL: ['failure', 'Kasus Pengobatan Setelah Gagal'],
  PUTUS: ['loss-to-follow-up', 'Kasus Setelah Loss To Follow Up'],
  LAIN: ['other', 'Kasus lain-lain'],
  TIDAK_DIKETAHUI: ['unknown', 'Kasus dengan riwayat pengobatan tidak diketahui'],
};
const LOKASI_TB = { PARU: ['154283005', 'Pulmonary tuberculosis'], EKSTRA_PARU: ['423997002', 'Tuberculosis, extrapulmonary'] };
const PADUAN = { KAT1: ['CP000007', 'OAT Kategori 1'], ANAK: ['CP000009', 'OAT Kategori Anak'] };
export const POPULASI_HIV = {
  IBU_HAMIL: [CS.snomed, '255409004', 'Pregnant woman'],
  PASIEN_TB: [CS.snomed, '56717001', 'Tuberculosis'],
  PASIEN_IMS: [CS.snomed, '8098009', 'Sexually transmitted infectious disease (disorder)'],
  WPS: [CS.snomed, '449344001', 'Sex worker'],
  LSL: [CS.snomed, '472986005', 'Sexually active with men'],
  PENASUN: [CS.snomed, '226034001', 'Injecting drug user'],
  WARIA: [KT, 'TK000035', 'Waria'],
  PASANGAN_RISTI: [KT, 'TK000037', 'Pasangan Risti'],
};

/** TB resisten obat? (TCM rifampisin resisten / paduan TBC RO). */
export const tbRo = (d) => d?.hasil_tcm === 'RIF_RES' || d?.paduan_oat === 'RO';

function refConditionIcd(data, sentIds, icd) {
  const dx = (data.diagnosa ?? []).find((x) => String(x.kode).toUpperCase() === String(icd ?? '').toUpperCase()) ?? (data.diagnosa ?? []).find((x) => /^A1[5-9]/.test(String(x.kode)));
  const id = dx ? sentIds?.get(kunci('diagnosa', dx.id, 'Condition')) : null;
  return id ? { reference: `Condition/${id}`, display: `${dx.kode} ${dx.nama}` } : null;
}

export function buildProgram(data, ctx) {
  const tb = data.useCase?.program?.tb ?? [];
  const hiv = data.useCase?.program?.hiv ?? [];
  if (!tb.length && !hiv.length) return hasilKosong();
  const warnings = [];
  const tbAktif = aktif(data, 'TB');
  const hivAktif = aktif(data, 'HIV');
  if (tb.length && !tbAktif) warnings.push('Use case Tuberkulosis nonaktif (SATUSEHAT → Use Case Program) — data SITB tidak dikirim');
  if (hiv.length && !hivAktif) warnings.push('Use case HIV nonaktif (SATUSEHAT → Use Case Program) — data SIHA tidak dikirim');
  if (!(tb.length && tbAktif) && !(hiv.length && hivAktif)) return hasilKosong(warnings);
  const missing = [];
  prasyaratDasar(data, ctx, missing);
  const encounter = refEncounter(ctx, missing);
  if (missing.length) return { bundle: null, meta: [], warnings, missing };
  const c = pengumpul(ctx, data);
  const subject = refPasien(data);
  const dokter = refNakes(data.dokter);
  const org = ref('Organization', ctx.orgId);

  if (tbAktif) {
    let episodeRef = data.useCase.program.episodeTb ? { reference: `EpisodeOfCare/${data.useCase.program.episodeTb}` } : null;
    for (const k of tb) {
      const d = k.data ?? {};
      const ro = tbRo(d);
      const tgl = fhirDate(d.tanggal_diagnosis ?? k.created_at);
      const dasar = { subject, encounter, performer: [dokter], effective: fhirDateTime(d.tanggal_diagnosis ?? k.created_at) };
      if (!episodeRef) {
        const cond = refConditionIcd(data, ctx.sentIds, k.icd10_kode);
        if (!cond) warnings.push(`Kasus SITB #${k.id}: diagnosis TBC (A15–A19) belum terkirim — EpisodeOfCare dikirim tanpa diagnosis`);
        episodeRef = c.add('sitb_episode', k.id, {
          resourceType: 'EpisodeOfCare',
          identifier: [{ system: `http://sys-ids.kemkes.go.id/episode-of-care/${ctx.orgId}`, value: `SITB-${k.id}` }],
          status: 'active',
          statusHistory: [{ status: 'waitlist', period: { start: tgl, end: tgl } }, { status: 'active', period: { start: tgl } }],
          type: [cc(EOC_TYPE, ro ? 'TB-RO' : 'TB-SO', ro ? 'Tuberkulosis Resisten Obat' : 'Tuberkulosis Sensitif Obat')],
          ...(cond ? { diagnosis: [{ condition: cond, role: cc(CS.diagnosisRole, 'AD', 'Admission diagnosis'), rank: 1 }] } : {}),
          patient: subject,
          managingOrganization: org,
          period: { start: tgl },
        });
      }
      const qItem = [{ linkId: '1.1', text: 'Kriteria Terduga TB', answer: [{ valueCoding: ro ? { system: KCT, code: 'QRI000002', display: 'Terduga TBC RO' } : { system: KCT, code: 'QRI000001', display: 'Terduga TBC SO' } }] }];
      if (RIWAYAT_TB[d.riwayat_pengobatan]) qItem.push({ linkId: '1.2', text: 'Klasifikasi tuberkulosis berdasarkan riwayat pengobatan', answer: [{ valueCoding: { system: PREV, code: RIWAYAT_TB[d.riwayat_pengobatan][0], display: RIWAYAT_TB[d.riwayat_pengobatan][1] } }] });
      if (LOKASI_TB[d.lokasi_anatomi]) qItem.push({ linkId: '1.4', text: 'Klasifikasi terduga tuberkulosis berdasarkan lokasi anatomis', answer: [{ valueCoding: { system: CS.snomed, code: LOKASI_TB[d.lokasi_anatomi][0], display: LOKASI_TB[d.lokasi_anatomi][1] } }] });
      if (ro) warnings.push(`Kasus SITB #${k.id}: kriteria terduga TBC RO (item 1.3) tidak tercatat di formulir SITB SIMRS`);
      c.add('sitb_q0001', k.id, {
        resourceType: 'QuestionnaireResponse',
        questionnaire: 'https://fhir.kemkes.go.id/Questionnaire/Q0001',
        status: 'completed',
        subject,
        encounter,
        authored: dasar.effective,
        ...(dokter ? { author: dokter } : {}),
        source: subject,
        item: [{ linkId: '1', text: 'Klasifikasi Kasus Terduga TB', item: qItem }],
      });
      if (STATUS_POS[d.status_hiv]) c.add('sitb_hiv', k.id, obs({ ...dasar, category: KAT_SURVEY, code: cc(CS.loinc, '55277-8', 'HIV status'), value: { valueCodeableConcept: { coding: [STATUS_POS[d.status_hiv]] } } }));
      if (STATUS_POS[d.status_dm]) c.add('sitb_dm', k.id, obs({ ...dasar, category: KAT_SURVEY, code: cc(CS.loinc, '33248-6', 'Diabetes status'), value: { valueCodeableConcept: { coding: [STATUS_POS[d.status_dm]] } } }));
      if (['BAKTERIOLOGIS', 'KLINIS'].includes(d.tipe_diagnosis)) {
        const kat = cc(CS.snomed, '106229004', 'Qualifier for type of diagnosis');
        const val = d.tipe_diagnosis === 'BAKTERIOLOGIS' ? ['tb-bac', 'Terkonfirmasi bakteriologis'] : ['tb-clin', 'Terdiagnosis klinis'];
        c.add('sitb_tipe_dx', k.id, obs({ ...dasar, category: [kat], code: kat, value: { valueCodeableConcept: cc('http://terminology.kemkes.go.id/CodeSystem/tb-case-definition', val[0], val[1]) } }));
      }
      const kategori = [cc(CP_CAT, ro ? 'TB-RO' : 'TB-SO', ro ? 'Tuberkulosis Resisten Obat' : 'Tuberkulosis Sensitif Obat')];
      const mulai = d.tanggal_mulai_obat ? fhirDate(d.tanggal_mulai_obat) : null;
      if (PADUAN[d.paduan_oat]) {
        c.add('sitb_careplan_oat', k.id, {
          resourceType: 'CarePlan',
          status: 'active',
          intent: 'plan',
          category: kategori,
          title: 'Rencana pengobatan tuberkulosis',
          subject,
          encounter,
          ...(mulai ? { period: { start: mulai } } : {}),
          created: dasar.effective,
          ...(dokter ? { author: dokter } : {}),
          activity: [{ detail: { code: cc(KCT, 'CP000006', 'Paduan OAT'), status: mulai ? 'in-progress' : 'not-started', productCodeableConcept: cc(KCT, PADUAN[d.paduan_oat][0], PADUAN[d.paduan_oat][1]) } }],
        });
      } else if (d.paduan_oat === 'RO') warnings.push(`Kasus SITB #${k.id}: paduan TBC RO (jangka pendek/panjang/individual) tidak tercatat rinci — CarePlan paduan tidak dikirim`);
      if (['DIOBATI_RS', 'DIRUJUK'].includes(d.tindak_lanjut)) {
        const performer = d.tindak_lanjut === 'DIRUJUK' ? [{ display: String(d.faskes_rujukan ?? 'Faskes rujukan').slice(0, 200) }] : [org];
        c.add('sitb_careplan_tl', k.id, {
          resourceType: 'CarePlan',
          status: 'active',
          intent: 'plan',
          category: kategori,
          title: 'Tindak lanjut diagnosis tuberkulosis',
          subject,
          encounter,
          created: dasar.effective,
          ...(dokter ? { author: dokter } : {}),
          activity: [{ detail: { code: cc(KT, 'TK000022', 'Akan diobati/dirujuk'), status: mulai && d.tindak_lanjut === 'DIOBATI_RS' ? 'in-progress' : 'not-started', performer } }],
        });
      }
      if ((d.hasil_tcm && d.hasil_tcm !== 'TIDAK') || (d.hasil_bta && d.hasil_bta !== 'TIDAK')) warnings.push(`Kasus SITB #${k.id}: hasil TCM/BTA dikirim lewat fase LAB (perlu order & Specimen) — bukan dari ringkasan formulir SITB`);
    }
    warnings.push('Encounter.episodeOfCare belum ditautkan otomatis (perlu PUT Encounter) — tautan episode dibuat SITB dari EpisodeOfCare & Condition');
  }

  if (hivAktif) {
    for (const k of hiv) {
      const d = k.data ?? {};
      if (d.jenis !== 'HIV') continue;
      const dasar = { subject, encounter, performer: [dokter], effective: fhirDateTime(d.tanggal_tes ?? k.created_at) };
      const pop = POPULASI_HIV[d.populasi];
      if (pop) {
        c.add('siha_populasi', k.id, obs({ ...dasar, category: KAT_SURVEY, code: cc(KT, 'TK000034', 'Kelompok Populasi'), component: [{ code: cc(pop[0], pop[1], pop[2]), valueBoolean: true }] }));
      } else if (d.populasi) warnings.push(`Kasus SIHA #${k.id}: kelompok populasi "${d.populasi}" tidak punya kode di playbook HIV`);
      if (d.hasil === 'REAKTIF') {
        const tgl = fhirDate(d.tanggal_tes ?? k.created_at);
        c.add('siha_episode', k.id, {
          resourceType: 'EpisodeOfCare',
          identifier: [{ system: `http://sys-ids.kemkes.go.id/episode-of-care/${ctx.orgId}`, value: `SIHA-${k.id}` }],
          status: 'waitlist',
          statusHistory: [{ status: 'waitlist', period: { start: tgl } }],
          type: [cc(KT, 'HIV', 'Human Immunodeficiency Virus')],
          patient: subject,
          managingOrganization: org,
          period: { start: tgl },
        });
      }
    }
    if (hiv.length) warnings.push('HIV Fase 1: hasil tes per reagen (R1–R3), Specimen, stadium, CD4 & ARV tidak dikirim — playbook butuh kode kit & spesimen yang tidak tercatat');
  }
  return c.hasil(warnings, []);
}
