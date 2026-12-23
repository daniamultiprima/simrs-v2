/**
 * FASE REGISTRI — registri KJSU terverifikasi (N1-13). Fungsi MURNI.
 *
 * Sumber: Registrasi Kanker v1.0 (1 Apr 2026, sandbox), Simplifikasi Registrasi Stroke v1.0 (5 Okt 2026),
 * Simplifikasi Registrasi Jantung v1.0 (13 Agu 2026), Registrasi Uronefrologi v1.5 (21 Agu 2024) —
 * https://satusehat.kemkes.go.id/platform/docs/id/interoperability/{kanker,stroke,registrasi-jantung,uronefro}/
 * + koleksi Postman resmi "SATUSEHAT PUBLIC" (ditandai [PM]: contoh resmi tanpa value set terbit).
 *
 * Semua registri: EpisodeOfCare (episodeofcare-type cancer / CVD / CAD / CKD; identifier
 * episode-of-care/{org}; POST "active" bila belum ada — playbook stroke/jantung/uronefro; diagnosis =
 * Condition ICD-10 terkirim; "finished" + period.end bila pasien meninggal) dan Composition
 * (TK000012 / TK000006 / TK000001 / TK000014) dengan section TK000002 Episode Perawatan,
 * TK000004 Diagnosis, dan section pemeriksaan per registri.
 *   KANKER   Condition TNM klinis (cancer-t/n/m-category; CC000003 bila tidak berlaku) + stage
 *            (254292007 Tumor staging; stadium klinis SNOMED / CS00000x); Condition topografi &
 *            morfologi ICD-O-3 [PM] (icd-o-topography, icd-o-morphology, 1240414004).
 *   STROKE   NIHSS 72089-6 (+interpretasi examination IP099352–5) masuk & pulang · mRS pra-stroke
 *            75859-9 · skrining disfagia 431765005 · merokok 72166-2 · Procedure trombolisis ICD-9-CM
 *            99.10 [PM] & trombektomi 39.74 [PM] (section TK000008 / TK000005).
 *   JANTUNG  Killip OC000168 · GRACE OC000169 (+interpretasi) · merokok 72166-2 (social-history) ·
 *            PJR OC000176 + OC000178 · waktu fibrinolisis OC000172 [PM] & wire OC000171 [PM] (TK000005).
 *   URONEFRO Hipertensi 38341003 & DM 73211009 (valueBoolean + komponen 715047008 / 31509003) ·
 *            batu 95566004 (+bodySite, OC000173 hidronefrosis) · eGFR 62238-1 [PM] · HD ICD-9-CM 39.95 [PM]
 *            (section TK000015).
 * TIDAK dikirim (tidak ada value set publik): modalitas terapi kanker selain kode ICD-9-CM tindakan
 * (sudah di fase INTI), grade & lateralitas & dasar diagnosis kanker, door-to-needle/balloon (dihitung &
 * diekspor lokal), tenekteplase, akses vaskular & CAPD — disimpan, diekspor ke RS pengampu (SE butir 8).
 */
import { CS, fhirDate, fhirDateTime } from '../fhir.util.js';
import { kunci, prasyaratDasar, ref, refEncounter, refNakes, refPasien } from './fhir-dasar.js';
import { KAT_EXAM, KAT_LAB, KAT_SOSIAL, KAT_SURVEY, KCT, cc, hasilKosong, obs, pengumpul, qty } from './usecase-dasar.js';
import { JENIS_REGISTRI, LOKASI_BATU, STADIUM_KANKER } from '../../registri-kjsu/registri.def.js';

const KT = CS.kemkes;
const EOC_TYPE = 'http://terminology.kemkes.go.id/CodeSystem/episodeofcare-type';
const EPISODE = {
  KANKER: ['cancer', 'Cancer Management Care'],
  STROKE: ['CVD', 'Cerebrovascular Disease Management Care'],
  JANTUNG: ['CAD', 'Coronary Arterial Disease Management Care'],
  URONEFRO: ['CKD', 'Chronic Kidney Disease'],
};
const KOMPOSISI = {
  KANKER: ['TK000012', 'Data Registrasi Kanker'],
  STROKE: ['TK000006', 'Data Registrasi Stroke'],
  JANTUNG: ['TK000001', 'Data Registrasi Jantung'],
  URONEFRO: ['TK000014', 'Data Registrasi Uronefrologi'],
};
const SECTION_PERIKSA = {
  STROKE: ['TK000008', 'Pemeriksaan Neurologis Stroke'],
  JANTUNG: ['TK000005', 'Tindakan/Prosedur Medis'],
  URONEFRO: ['TK000015', 'Pemeriksaan Uronefrologi'],
};
const KAT_PROBLEM = [cc(CS.conditionCategory, 'problem-list-item', 'Problem List Item')];
const AKTIF = cc(CS.conditionClinical, 'active', 'Active');
export const ROKOK = { YA: ['77176002', 'Smoker'], MANTAN: ['8517006', 'Ex-smoker'], TIDAK: ['8392000', 'Non-smoker'], TIDAK_DIKETAHUI: ['261665006', 'Unknown'] };
const MRS = ['LA6111-4', 'LA6112-2', 'LA6113-0', 'LA6114-8', 'LA6115-5', 'LA10137-0', 'LA10138-8'];
const DISFAGIA = { NORMAL: ['162023004', 'No problem swallowing'], GANGGUAN: ['288939007', 'Difficulty swallowing'], TIDAK_DILAKUKAN: ['262008008', 'Not performed'] };
const KILLIP = {
  I: [KCT, 'OV000373', 'Tidak ada tanda klinis gagal jantung'],
  II: [CS.snomed, '85232009', 'Left heart failure'],
  III: [CS.snomed, '40541001', 'Acute pulmonary edema'],
  IV: [CS.snomed, '89138009', 'Cardiogenic shock'],
  NA: [KCT, 'OV000374', 'Tidak dapat diaplikasikan / tidak tersedia'],
};
const PJR = { TIDAK: ['OV000404', 'Tidak sama sekali'], TIDAK_TERATUR: ['OV000405', 'Iya dan tidak teratur'], TERATUR: ['OV000406', 'Iya dan teratur'] };
const PJR_OBAT = { BPG: ['OV000401', 'Benzatin Penicillin G (BPG) intramuskular'], PENISILIN_ORAL: ['OV000402', 'Penicillin oral'], ERITROMISIN: ['OV000403', 'Erythromycin oral'] };
const HIDRONEFROSIS = { TIDAK: [KCT, 'OV000352', 'Tidak ada hidronefrosis'], G1: [CS.snomed, '258351006', 'Grade 1'], G2: [CS.snomed, '258352004', 'Grade 2'], G3: [CS.snomed, '258353009', 'Grade 3'], G4: [CS.snomed, '258354003', 'Grade 4'] };

/** Interpretasi NIHSS (Lampiran Terminologi Stroke, CodeSystem examination). */
export function interpretasiNihss(skor) {
  const s = Number(skor);
  if (!Number.isInteger(s) || s < 0) return null;
  const sys = 'http://terminology.kemkes.go.id/CodeSystem/examination';
  if (s <= 5) return cc(sys, 'IP099352', 'defisit neurologis ringan');
  if (s <= 14) return cc(sys, 'IP099353', 'defisit neurologis sedang / cukup berat');
  if (s <= 24) return cc(sys, 'IP099354', 'defisit neurologis berat');
  return cc(sys, 'IP099355', 'defisit neurologis sangat berat');
}
/** Interpretasi skor GRACE (Simplifikasi Registrasi Jantung). */
export function interpretasiGrace(skor) {
  const s = Number(skor);
  if (!Number.isFinite(s)) return null;
  if (s < 109) return cc(CS.snomed, '723505004', 'Low risk');
  if (s <= 140) return cc(CS.snomed, '25594002', 'Moderate risk of');
  return cc(CS.snomed, '723509005', 'High risk');
}

function satuKasus(c, data, ctx, k, warnings) {
  const d = k.data ?? {};
  const subject = refPasien(data);
  const encounter = ref('Encounter', ctx.encounterId);
  const verifikator = refNakes(k.verifikator);
  const dasar = { subject, encounter, performer: [verifikator], effective: fhirDateTime(k.tanggal_diagnosis) };
  const condId = k.diagnosa_id ? ctx.sentIds?.get(kunci('diagnosa', k.diagnosa_id, 'Condition')) : null;
  if (!condId) warnings.push(`Registri #${k.id}: Condition ICD-10 ${k.icd10_kode} belum terkirim — EpisodeOfCare tanpa diagnosis`);
  const condRef = condId ? { reference: `Condition/${condId}`, display: k.icd10_kode } : null;
  const meninggal = d.status_vital === 'MENINGGAL' && d.tanggal_meninggal;
  const mulai = fhirDate(k.tanggal_diagnosis);
  const ep = EPISODE[k.jenis];
  const episode = c.add('registri_episode', k.id, {
    resourceType: 'EpisodeOfCare',
    identifier: [{ system: `http://sys-ids.kemkes.go.id/episode-of-care/${ctx.orgId}`, value: `REG-${k.jenis}-${k.id}` }],
    status: meninggal ? 'finished' : 'active',
    statusHistory: [{ status: 'active', period: { start: mulai, ...(meninggal ? { end: fhirDate(d.tanggal_meninggal) } : {}) } }, ...(meninggal ? [{ status: 'finished', period: { start: fhirDate(d.tanggal_meninggal) } }] : [])],
    type: [cc(EOC_TYPE, ep[0], ep[1])],
    ...(condRef ? { diagnosis: [{ condition: condRef, role: cc(CS.diagnosisRole, 'DD', 'Discharge diagnosis'), rank: 1 }] } : {}),
    patient: subject,
    managingOrganization: ref('Organization', ctx.orgId),
    period: { start: mulai, ...(meninggal ? { end: fhirDate(d.tanggal_meninggal) } : {}) },
  });
  const diag = condRef ? [condRef] : [];
  const periksa = [];
  const tindakan = [];
  const proc = (entitas, kode, display, waktu) =>
    c.add(entitas, k.id, {
      resourceType: 'Procedure',
      status: 'completed',
      category: cc(CS.snomed, '277132007', 'Therapeutic procedure'),
      code: cc(CS.icd9cm, kode, display),
      subject,
      encounter,
      performedDateTime: fhirDateTime(waktu),
      ...(condRef ? { reasonReference: [condRef] } : {}),
      ...(verifikator ? { performer: [{ actor: verifikator }] } : {}),
    });

  if (k.jenis === 'KANKER') {
    const coding = d.tnm_berlaku === false
      ? [{ system: KCT, code: 'CC000003', display: 'TNM tidak dapat diaplikasikan' }]
      : [
          d.t && { system: 'http://terminology.kemkes.go.id/CodeSystem/cancer-t-category', code: d.t, display: d.t },
          d.n && { system: 'http://terminology.kemkes.go.id/CodeSystem/cancer-n-category', code: d.n, display: d.n },
          d.m && { system: 'http://terminology.kemkes.go.id/CodeSystem/cancer-m-category', code: d.m, display: d.m },
        ].filter(Boolean);
    const st = STADIUM_KANKER[d.stadium];
    if (coding.length) {
      diag.push(
        c.add('registri_tnm', k.id, {
          resourceType: 'Condition',
          clinicalStatus: AKTIF,
          category: KAT_PROBLEM,
          code: { coding, text: 'TNM Klinis' },
          subject,
          encounter,
          recordedDate: fhirDateTime(k.verifikasi_at ?? k.tanggal_diagnosis),
          ...(st ? { stage: [{ summary: cc(st[0].startsWith('CS') ? KCT : CS.snomed, st[0], st[1]), type: cc(CS.snomed, '254292007', 'Tumor staging') }] } : {}),
        }),
      );
    }
    if (d.topografi && d.morfologi) {
      diag.push(
        c.add('registri_topomorf', k.id, {
          resourceType: 'Condition',
          clinicalStatus: AKTIF,
          category: KAT_PROBLEM,
          code: {
            coding: [
              { system: 'http://terminology.kemkes.go.id/CodeSystem/icd-o-topography', code: d.topografi },
              { system: 'http://terminology.kemkes.go.id/CodeSystem/icd-o-morphology', code: d.morfologi },
              { system: CS.snomed, code: '1240414004', display: 'Malignant neoplasm' },
            ],
            text: `Topografi ${d.topografi}, morfologi ${d.morfologi}`,
          },
          subject,
          encounter,
          onsetDateTime: fhirDateTime(k.tanggal_diagnosis),
          recordedDate: fhirDateTime(k.verifikasi_at ?? k.tanggal_diagnosis),
        }),
      );
    }
    if ((d.terapi ?? []).length) warnings.push(`Registri #${k.id}: modalitas terapi kanker disimpan & diekspor lokal (value set belum terbit); tindakan ber-ICD-9-CM terkirim di fase INTI`);
  }
  if (k.jenis === 'STROKE') {
    for (const [field, entitas, waktu] of [['nihss_masuk', 'registri_nihss_masuk', d.waktu_tiba], ['nihss_pulang', 'registri_nihss_pulang', null]]) {
      if (d[field] == null) continue;
      periksa.push(c.add(entitas, k.id, obs({ ...dasar, effective: fhirDateTime(waktu) ?? dasar.effective, category: KAT_EXAM, code: cc(CS.loinc, '72089-6', 'Total score [NIH Stroke Scale]'), interpretation: interpretasiNihss(d[field]), value: { valueQuantity: qty(d[field], '{score}') } })));
    }
    if (d.mrs_pra != null) periksa.push(c.add('registri_mrs_pra', k.id, obs({ ...dasar, category: KAT_EXAM, code: cc(CS.loinc, '75859-9', 'Modified rankin scale'), value: { valueCodeableConcept: cc(CS.loinc, MRS[d.mrs_pra], String(d.mrs_pra)) } })));
    if (DISFAGIA[d.disfagia]) periksa.push(c.add('registri_disfagia', k.id, obs({ ...dasar, category: KAT_EXAM, code: cc(CS.snomed, '431765005', 'Screening for dysphagia'), value: { valueCodeableConcept: cc(CS.snomed, DISFAGIA[d.disfagia][0], DISFAGIA[d.disfagia][1]) } })));
    if (ROKOK[d.merokok]) periksa.push(c.add('registri_rokok', k.id, obs({ ...dasar, category: KAT_SURVEY, code: cc(CS.loinc, '72166-2', 'Tobacco smoking status'), value: { valueCodeableConcept: cc(CS.snomed, ROKOK[d.merokok][0], ROKOK[d.merokok][1]) } })));
    if (d.trombolisis && d.waktu_trombolisis) tindakan.push(proc('registri_trombolisis', '99.10', 'Injection or infusion of thrombolytic agent', d.waktu_trombolisis));
    if (d.trombektomi && d.waktu_trombektomi) tindakan.push(proc('registri_trombektomi', '39.74', 'Endovascular removal of obstruction from head and neck vessel(s)', d.waktu_trombektomi));
  }
  if (k.jenis === 'JANTUNG') {
    if (KILLIP[d.killip]) periksa.push(c.add('registri_killip', k.id, obs({ ...dasar, category: KAT_EXAM, code: cc(KCT, 'OC000168', 'Klasifikasi Killip'), value: { valueCodeableConcept: cc(...KILLIP[d.killip]) } })));
    if (d.grace != null) periksa.push(c.add('registri_grace', k.id, obs({ ...dasar, category: KAT_EXAM, code: cc(KCT, 'OC000169', 'GRACE Score'), interpretation: interpretasiGrace(d.grace), value: { valueQuantity: qty(d.grace, '{score}') } })));
    if (ROKOK[d.merokok]) periksa.push(c.add('registri_rokok', k.id, obs({ ...dasar, category: KAT_SOSIAL, code: cc(CS.loinc, '72166-2', 'Tobacco smoking status'), value: { valueCodeableConcept: cc(CS.snomed, ROKOK[d.merokok][0], ROKOK[d.merokok][1]) } })));
    if (PJR[d.pjr_pencegahan]) {
      const komponen = PJR_OBAT[d.pjr_obat] ? [{ code: cc(KCT, 'OC000178', 'Jenis Obat Pencegahan Sekunder PJR'), valueCodeableConcept: cc(KCT, ...PJR_OBAT[d.pjr_obat]) }] : undefined;
      periksa.push(c.add('registri_pjr', k.id, obs({ ...dasar, category: KAT_EXAM, code: cc(KCT, 'OC000176', 'Pencegahan Sekunder Penyakit Jantung Rematik'), component: komponen, value: { valueCodeableConcept: cc(KCT, ...PJR[d.pjr_pencegahan]) } })));
    }
    if (d.reperfusi === 'FIBRINOLISIS' && d.waktu_fibrinolisis) periksa.push(c.add('registri_fibrinolisis', k.id, obs({ ...dasar, category: KAT_EXAM, code: cc(KCT, 'OC000172', 'Tanggal dan jam mulai dimasukkan obat fibrinolisis'), value: { valueDateTime: fhirDateTime(d.waktu_fibrinolisis) } })));
    if (d.reperfusi === 'PCI_PRIMER' && d.waktu_wire) periksa.push(c.add('registri_wire', k.id, obs({ ...dasar, category: KAT_EXAM, code: cc(KCT, 'OC000171', 'Tanggal dan jam wire menembus lesi'), value: { valueDateTime: fhirDateTime(d.waktu_wire) } })));
  }
  if (k.jenis === 'URONEFRO') {
    const bool = (v) => (v === true || v === false ? v : undefined);
    const penyerta = (field, entitas, code, display, obat, terkontrol) => {
      if (bool(d[field]) === undefined) return;
      const component = [
        bool(d[obat]) !== undefined && { code: cc(CS.snomed, '715047008', 'Does obtain medication'), valueBoolean: d[obat] },
        bool(d[terkontrol]) !== undefined && { code: cc(CS.snomed, '31509003', 'Controlled'), valueBoolean: d[terkontrol] },
      ].filter(Boolean);
      periksa.push(c.add(entitas, k.id, obs({ ...dasar, category: KAT_SURVEY, code: cc(CS.snomed, code, display), component: d[field] ? component : undefined, value: { valueBoolean: d[field] } })));
    };
    penyerta('hipertensi', 'registri_ht', '38341003', 'Hypertension', 'ht_obat', 'ht_terkontrol');
    penyerta('dm', 'registri_dm', '73211009', 'Diabetes mellitus', 'dm_obat', 'dm_terkontrol');
    if (bool(d.batu) !== undefined) {
      const lok = LOKASI_BATU[d.batu_lokasi];
      const hn = HIDRONEFROSIS[d.hidronefrosis];
      periksa.push(
        c.add('registri_batu', k.id, obs({
          ...dasar,
          category: KAT_EXAM,
          code: cc(CS.snomed, '95566004', 'Urinary stone'),
          bodySite: d.batu && lok ? cc(CS.snomed, lok[0], lok[1], lok[2]) : undefined,
          component: d.batu && hn ? [{ code: cc(KCT, 'OC000173', 'Derajat hidronefrosis'), valueCodeableConcept: cc(...hn) }] : undefined,
          value: { valueBoolean: d.batu },
        })),
      );
    }
    if (d.egfr != null) periksa.push(c.add('registri_egfr', k.id, obs({ ...dasar, category: KAT_LAB, code: cc(CS.loinc, '62238-1', 'Glomerular filtration rate [Volume Rate/Area] in Serum, Plasma or Blood by Creatinine-based formula (CKD-EPI)/1.73 sq M'), value: { valueQuantity: qty(d.egfr, 'mL/min/{1.73_m2}') } })));
    if (d.dialisis === 'HD' && d.tanggal_mulai_dialisis) tindakan.push(proc('registri_hd', '39.95', 'Hemodialysis', d.tanggal_mulai_dialisis));
    if (['CAPD', 'TRANSPLANTASI'].includes(d.dialisis)) warnings.push(`Registri #${k.id}: ${d.dialisis} disimpan lokal (kode tindakan di playbook "menyesuaikan" — kirim lewat tindakan ICD-9-CM kunjungan)`);
  }

  const kom = KOMPOSISI[k.jenis];
  const sec = (code, display, entries) => (entries.filter(Boolean).length ? { title: display, code: cc(KT, code, display), entry: entries.filter(Boolean).map((x) => ({ reference: x.reference })) } : null);
  const sp = SECTION_PERIKSA[k.jenis];
  c.add('registri_komposisi', k.id, {
    resourceType: 'Composition',
    identifier: { system: `http://sys-ids.kemkes.go.id/composition/${ctx.orgId}`, value: `REG-${k.jenis}-${k.id}` },
    status: 'final',
    type: cc(KT, kom[0], kom[1]),
    subject,
    encounter,
    date: fhirDateTime(k.verifikasi_at),
    author: [verifikator],
    title: kom[1],
    attester: [{ mode: 'legal', party: verifikator }],
    custodian: ref('Organization', ctx.orgId),
    section: [
      sec('TK000002', 'Episode Perawatan', [episode]),
      sp && sp[0] !== 'TK000005' ? sec(sp[0], sp[1], periksa) : null,
      sec('TK000005', 'Tindakan/Prosedur Medis', [...(sp?.[0] === 'TK000005' ? periksa : []), ...tindakan]),
      sec('TK000004', 'Diagnosis', diag),
    ].filter(Boolean),
  });
}

export function buildRegistri(data, ctx) {
  const list = data.useCase?.registri ?? [];
  if (!list.length) return hasilKosong();
  const warnings = [];
  const kirim = list.filter((k) => {
    const uc = JENIS_REGISTRI[k.jenis]?.usecase;
    if (data.useCase?.aktif?.[uc]) return true;
    warnings.push(`Registri ${JENIS_REGISTRI[k.jenis]?.label ?? k.jenis} #${k.id}: use case nonaktif — disimpan & diekspor lokal saja`);
    return false;
  });
  if (!kirim.length) return hasilKosong(warnings);
  const missing = [];
  prasyaratDasar(data, ctx, missing);
  refEncounter(ctx, missing);
  for (const k of kirim) if (!k.verifikator?.ihs) missing.push(`Registri #${k.id}: verifikator (${k.verifikator?.nama ?? 'pengguna tanpa data nakes'}) belum memiliki IHS Practitioner`);
  if (missing.length) return { bundle: null, meta: [], warnings, missing };
  const c = pengumpul(ctx, data);
  for (const k of kirim) satuKasus(c, data, ctx, k, warnings);
  return c.hasil(warnings, []);
}
