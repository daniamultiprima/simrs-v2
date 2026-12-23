/**
 * FASE KLINIS_LANJUT — langkah Playbook Rawat Inap v6.0 yang sebelumnya belum dikirim (N2-09).
 * Fungsi MURNI (tanpa DB), diuji di tests/satusehat-klinis-lanjut.test.js.
 *
 * Sumber: https://satusehat.kemkes.go.id/platform/docs/id/interoperability/rawat-inap-new/
 * (dibaca 2026-11-17) + halaman resource FamilyMemberHistory / MedicationStatement /
 * MedicationAdministration. Semua kode SNOMED/LOINC di bawah dicek aktif di tx.fhir.org
 * (SNOMED CT International 2026-07-01). HANYA data RME yang SUDAH ADA & TERKODE yang dikirim:
 *
 *  §3  FamilyMemberHistory  ← kunjungan_terkode RIWAYAT_KELUARGA (SNOMED < 416471007 |Family history
 *                             of clinical finding|); relationship v3-RoleCode FAMMEMB; status "partial"
 *                             (contoh resmi); identifier familymemberhistory/{org} (contoh resmi).
 *  §3  MedicationStatement  ← rekonsiliasi obat tahap ADMISI bersumber OBAT_RUMAH/RUJUKAN dengan barang
 *                             ber-KFA (medicationCodeableConcept KFA; category medication-statement-category
 *                             "community" = obat yang dipakai di rumah). Obat dari RS sendiri tidak dikirim
 *                             (playbook: pakai medicationReference ke MedicationDispense — sudah di fase OBAT).
 *  §4  Observation exam     ← asesmen awal medis: thorax → LOINC 11391-0 (Chest), abdomen → 10191-5;
 *                             kesadaran → 67775-7 Level of responsiveness (SNOMED 248234008/300202002/
 *                             450847001/422768004). "Kepala & leher" / "ekstremitas" tidak dikirim karena
 *                             form menggabungkan beberapa bagian tubuh yang di playbook berkode terpisah.
 *  §5  Observation survey   ← asesmen awal keperawatan status psikologis → LOINC 8693-4 Mental Status
 *                             (SNOMED 17326005/48694002/1402001/75408008/420038007, lain-lain 74964007).
 *                             Skor ADL WHODAS 2.0 (715823002) TIDAK dikirim: form RS memakai kategori
 *                             Mandiri/Bantuan, bukan skor WHODAS.
 *  §6  ClinicalImpression   ← "Riwayat penyakit sekarang" asesmen awal medis; code SNOMED 312850006.
 *  §7  Goal                 ← kunjungan_terkode TUJUAN_PERAWATAN (SNOMED < 404684003); lifecycleStatus
 *                             planned; category goal-category#nursing; addresses = diagnosis terkirim.
 *  §14 RiskAssessment       ← kunjungan_terkode PENILAIAN_RISIKO: code SNOMED < 225338004, prediction
 *                             .outcome SNOMED < 64572001 (opsional), qualitativeRisk risk-probability.
 *  §19 MedicationAdministration ← eMAR berstatus DIBERIKAN dengan barang ber-KFA; Medication "contained"
 *                             (pola fase OBAT), route ATC, dose (v3-orderableDrugForm / UCUM),
 *                             request = MedicationRequest terkirim, category medication-admin-category.
 *  §23 Pemulangan           ← form RENCANA_PULANG (kriteria → Observation OC000055 clinical-term:
 *                             ≥65 th 105436006, keterbatasan mobilitas 928000, perawatan lanjutan OV000072,
 *                             bantuan ADL 443430002, tidak masuk kriteria OV000073) + CarePlan 736372004
 *                             Discharge care plan (form RENCANA_PULANG & rencana pulang MPP).
 *
 * ASUMSI (dicatat di laporan; perlu konfirmasi validator dengan kredensial asli): identifier
 * MedicationAdministration/MedicationStatement/Goal/RiskAssessment tidak dikirim (opsional & system resmi
 * tidak dipublikasikan); kategori MedicationAdministration memakai CodeSystem FHIR R4
 * medication-admin-category (inpatient/outpatient) karena playbook tidak menyebut sistemnya.
 */
import { CS, EXT, SYS, fhirDateTime } from '../fhir.util.js';
import { bundleOf, clean, collector, prasyaratDasar, refDiagnosisTerkirim, refEncounter, refNakes, refPasien, kunci } from './fhir-dasar.js';

const KEMKES_CT = CS.kemkesClinicalTerm;
const coding = (sistem, kode, display) => ({ system: { SNOMED: CS.snomed, LOINC: CS.loinc, KEMKES: CS.kemkes }[sistem] ?? sistem, code: kode, display });

// ---- Pemeriksaan fisik (Tabel 5) -----------------------------------------------------------
export const PERIKSA_FISIK = [
  { key: 'thorax', code: '11391-0', display: 'Physical findings of Chest Narrative' },
  { key: 'abdomen', code: '10191-5', display: 'Physical findings of Abdomen Narrative' },
];
/** Kesadaran (form) → Level of responsiveness (LOINC 67775-7). "Apatis" tidak punya padanan. */
export const KESADARAN = {
  'Compos mentis': { code: '248234008', display: 'Mentally alert' },
  Somnolen: { code: '300202002', display: 'Response to voice' },
  Sopor: { code: '450847001', display: 'Responds to pain' },
  Koma: { code: '422768004', display: 'Unresponsive' },
};
/** Status psikologis (form keperawatan) → value set Tabel 6 (display sesuai playbook). */
export const STATUS_PSIKOLOGIS = {
  Tenang: { code: '17326005', display: 'Well in self' },
  Cemas: { code: '48694002', display: 'Feeling anxious' },
  Takut: { code: '1402001', display: 'Afraid' },
  Marah: { code: '75408008', display: 'Feeling angry' },
  Sedih: { code: '420038007', display: 'Feeling unhappy' },
  'Kecenderungan bunuh diri': { code: '74964007', display: 'Other', text: 'Kecenderungan bunuh diri' },
};
/** Kriteria rencana pemulangan (form RENCANA_PULANG) → value set OC000055. */
export const KRITERIA_PULANG = [
  { key: 'umur_65', coding: { system: CS.snomed, code: '105436006', display: 'Elderly person' } },
  { key: 'keterbatasan_mobilitas', coding: { system: CS.snomed, code: '928000', display: 'Musculoskeletal disorder' } },
  { key: 'perawatan_lanjutan', coding: { system: KEMKES_CT, code: 'OV000072', display: 'Pasien dengan perawatan berkelanjutan atau panjang' } },
  { key: 'bantuan_adl', coding: { system: CS.snomed, code: '443430002', display: 'Requires assistance with all daily activities' } },
];
const TIDAK_MASUK_KRITERIA = { system: KEMKES_CT, code: 'OV000073', display: 'Tidak masuk kriteria' };
/** risk-probability (FHIR R4). */
export const RISIKO_KUALITATIF = {
  negligible: 'Negligible likelihood',
  low: 'Low likelihood',
  moderate: 'Moderate likelihood',
  high: 'High likelihood',
  certain: 'Certain',
};
const RISK_PROB = 'http://terminology.hl7.org/CodeSystem/risk-probability';
const GOAL_CATEGORY = 'http://terminology.hl7.org/CodeSystem/goal-category';
const ROLE_CODE = CS.roleCode;
const MED_ADMIN_CAT = 'http://terminology.hl7.org/CodeSystem/medication-admin-category';
const MED_STMT_CAT = 'http://terminology.hl7.org/CodeSystem/medication-statement-category';
const SYS_FMH = (org) => `http://sys-ids.kemkes.go.id/familymemberhistory/${org}`;

// ---- Obat: rute, bentuk, dosis -----------------------------------------------------------------
/** Rute teks → kode rute ATC (sama dengan fase OBAT, bundle.builder.js#ruteAtc). */
export function ruteAtcTeks(teks) {
  const s = String(teks ?? '').toLowerCase().trim();
  if (!s) return null;
  if (/^(po|p\.o\.?|oral|per ?oral|diminum|minum)\b/.test(s)) return { code: 'O', display: 'Oral' };
  if (/sublingual|sub ?lingual|\bsl\b/.test(s)) return { code: 'SL', display: 'Sublingual' };
  if (/inj|iv\b|i\.v|im\b|i\.m|sc\b|s\.c|intravena|intramuskular|subkutan|parenteral|infus/.test(s)) return { code: 'P', display: 'Parenteral' };
  if (/rekt|rect|supp/.test(s)) return { code: 'R', display: 'Rectal' };
  if (/vagin/.test(s)) return { code: 'V', display: 'Vaginal' };
  if (/nasal|hidung/.test(s)) return { code: 'N', display: 'Nasal' };
  if (/transdermal|patch|tempel/.test(s)) return { code: 'TD', display: 'Transdermal' };
  if (/inhal|nebul|hirup/.test(s)) return { code: 'Inhal', display: 'Inhalation' };
  return null;
}

const BENTUK = [
  [/^tab|tablet|kaplet/, 'TAB', 'Tablet'],
  [/^kap|caps/, 'CAP', 'Capsule'],
  [/supp/, 'SUPP', 'Suppository'],
  [/puyer|bubuk|serbuk|powder|bungkus/, 'POWD', 'Powder'], // PWD ditolak sandbox SATUSEHAT
];
const UCUM = { mg: 'mg', g: 'g', gram: 'g', mcg: 'ug', 'µg': 'ug', ug: 'ug', ml: 'mL', cc: 'mL', iu: '[iU]', unit: '[iU]', ui: '[iU]' };

/**
 * Dosis teks eMAR ("1 tablet", "500 mg", "2,5 ml") → Quantity FHIR. Satuan massa/volume → UCUM;
 * tablet/kapsul/suppositoria/puyer → v3-orderableDrugForm (pola fase OBAT). Selain itu null.
 */
export function dosisQuantity(teks) {
  const m = String(teks ?? '').trim().match(/^(\d+(?:[.,]\d+)?|\d+\/\d+|½)\s*([a-zA-Zµ]+)?/);
  if (!m) return null;
  const v = m[1] === '½' ? 0.5 : m[1].includes('/') ? Number(m[1].split('/')[0]) / Number(m[1].split('/')[1]) : Number(m[1].replace(',', '.'));
  if (!Number.isFinite(v) || v <= 0) return null;
  const u = String(m[2] ?? '').toLowerCase();
  if (UCUM[u]) return { value: v, unit: UCUM[u], system: CS.ucum, code: UCUM[u] };
  for (const [re, code] of BENTUK) if (re.test(u)) return { value: v, unit: code, system: CS.orderableDrugForm, code };
  return null;
}

const MED_FORM = [
  [/kaplet salut selaput/, 'BS023', 'Kaplet Salut Selaput'],
  [/^tablet$|^tab$/, 'BS066', 'Tablet'],
  [/^kapsul$/, 'BS019', 'Kapsul'],
  [/^infus/, 'BS035', 'Infus'],
];
const medForm = (bentuk) => {
  const s = String(bentuk ?? '').toLowerCase().trim();
  for (const [re, code, display] of MED_FORM) if (re.test(s)) return { coding: [{ system: CS.medicationForm, code, display }] };
  return undefined;
};

const ya = (v) => String(v ?? '').trim().toLowerCase() === 'ya';
const tidak = (v) => String(v ?? '').trim().toLowerCase() === 'tidak';
const teksIsi = (v) => {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, 4000) : null;
};
const daftar = (v) => (Array.isArray(v) ? v.map(String) : v ? [String(v)] : []);

/**
 * @param {object} data hasil loadKunjunganData (memakai data.klinisLanjut, pasien, kunjungan, dokter, diagnosa)
 * @param {{ orgId:string, sent?:Set<string>, sentIds?:Map<string,string>, encounterId?:string }} ctx
 */
export function buildKlinisLanjut(data, ctx) {
  const missing = [];
  const warnings = [];
  const L = data.klinisLanjut ?? {};
  const adaData =
    L.riwayatKeluarga?.length || L.tujuan?.length || L.risiko?.length || L.obatRumah?.length || L.pemberian?.length ||
    L.asesmenMedis || L.asesmenKeperawatan || L.rencanaPulang || L.mpp;
  if (!adaData) return { bundle: null, meta: [], warnings, missing: [] };
  prasyaratDasar(data, ctx, missing);
  const enc = refEncounter(ctx, missing);
  if (missing.length) return { bundle: null, meta: [], warnings, missing };

  const c = collector(ctx);
  const subject = refPasien(data);
  const dpjp = refNakes(data.dokter);
  const k = data.kunjungan;
  const condRefs = refDiagnosisTerkirim(data, ctx.sentIds);

  // ---- §3 FamilyMemberHistory ---------------------------------------------------------------
  for (const t of L.riwayatKeluarga ?? []) {
    c.add('kunjungan_terkode', t.id, clean({
      resourceType: 'FamilyMemberHistory',
      identifier: [{ system: SYS_FMH(ctx.orgId), use: 'official', value: `FMH-${t.id}` }],
      status: 'partial',
      patient: subject,
      date: fhirDateTime(t.waktu),
      relationship: { coding: [{ system: ROLE_CODE, code: 'FAMMEMB', display: 'family member' }] },
      condition: [{ code: { coding: [coding(t.sistem, t.kode, t.display)], text: t.teks || undefined } }],
    }));
  }

  // ---- §3 MedicationStatement (obat yang dibawa/dipakai di rumah) ------------------------------
  for (const r of L.obatRumah ?? []) {
    if (!r.kfa) {
      warnings.push(`Riwayat obat "${r.nama_obat}" dilewati: tidak tertaut ke obat master ber-KFA`);
      continue;
    }
    const rute = ruteAtcTeks(r.rute);
    const teksDosis = [r.dosis, r.frekuensi].filter(Boolean).join(', ');
    c.add('rekonsiliasi_obat', r.id, clean({
      resourceType: 'MedicationStatement',
      status: r.keputusan === 'HENTI' ? 'stopped' : 'active',
      category: { coding: [{ system: MED_STMT_CAT, code: 'community', display: 'Community' }] },
      medicationCodeableConcept: { coding: [{ system: CS.kfa, code: r.kfa, display: r.barang_nama ?? r.nama_obat }] },
      subject,
      context: enc,
      dateAsserted: fhirDateTime(r.waktu),
      informationSource: subject,
      dosage: teksDosis || rute ? [{ text: teksDosis || undefined, route: rute ? { coding: [{ system: CS.atcRoute, code: rute.code, display: rute.display }] } : undefined }] : undefined,
      note: r.catatan ? [{ text: String(r.catatan).slice(0, 500) }] : undefined,
    }));
  }

  // ---- §4–5 Observation pemeriksaan fisik & fungsional ---------------------------------------
  const am = L.asesmenMedis;
  if (am?.data) {
    const performer = refNakes(am.penulis) ?? dpjp;
    for (const f of PERIKSA_FISIK) {
      const v = teksIsi(am.data[f.key]);
      if (!v) continue;
      c.add(`asesmen_fisik:${f.code}`, am.id, clean({
        resourceType: 'Observation',
        status: 'final',
        category: [{ coding: [{ system: CS.obsCategory, code: 'exam', display: 'Exam' }] }],
        code: { coding: [{ system: CS.loinc, code: f.code, display: f.display }] },
        subject,
        performer: performer ? [performer] : undefined,
        encounter: enc,
        effectiveDateTime: fhirDateTime(am.waktu),
        issued: fhirDateTime(am.waktu),
        valueString: v,
      }));
    }
    const ks = am.data.kesadaran ? KESADARAN[String(am.data.kesadaran)] : null;
    if (am.data.kesadaran && !ks) warnings.push(`Kesadaran "${am.data.kesadaran}" tidak punya padanan Level of responsiveness (67775-7) — tidak dikirim`);
    if (ks) {
      c.add('asesmen_kesadaran', am.id, clean({
        resourceType: 'Observation',
        status: 'final',
        category: [{ coding: [{ system: CS.obsCategory, code: 'exam', display: 'Exam' }] }],
        code: { coding: [{ system: CS.loinc, code: '67775-7', display: 'Level of responsiveness' }] },
        subject,
        performer: performer ? [performer] : undefined,
        encounter: enc,
        effectiveDateTime: fhirDateTime(am.waktu),
        issued: fhirDateTime(am.waktu),
        valueCodeableConcept: { coding: [{ system: CS.snomed, code: ks.code, display: ks.display }], text: String(am.data.kesadaran) },
      }));
    }
    // ---- §6 ClinicalImpression riwayat perjalanan penyakit ----
    const rps = teksIsi(am.data.rps);
    if (rps) {
      c.add('asesmen_rpp', am.id, clean({
        resourceType: 'ClinicalImpression',
        identifier: [{ system: SYS.clinicalImpression(ctx.orgId), use: 'official', value: `RPP-${k.no_registrasi}-${am.id}` }],
        status: 'completed',
        code: { coding: [{ system: CS.snomed, code: '312850006', display: 'History of disorder' }] },
        description: 'Riwayat perjalanan penyakit',
        subject,
        encounter: enc,
        effectiveDateTime: fhirDateTime(am.waktu),
        date: fhirDateTime(am.waktu),
        assessor: performer ?? undefined,
        problem: condRefs.length ? condRefs : undefined,
        summary: rps,
      }));
    }
  }
  const ak = L.asesmenKeperawatan;
  if (ak?.data) {
    const performer = refNakes(ak.penulis) ?? dpjp;
    for (const opsi of daftar(ak.data.status_psikologis)) {
      const sp = STATUS_PSIKOLOGIS[opsi];
      if (!sp) continue;
      c.add(`asesmen_psikologis:${sp.code}`, ak.id, clean({
        resourceType: 'Observation',
        status: 'final',
        category: [{ coding: [{ system: CS.obsCategory, code: 'survey', display: 'Survey' }] }],
        code: { coding: [{ system: CS.loinc, code: '8693-4', display: 'Mental Status' }] },
        subject,
        performer: performer ? [performer] : undefined,
        encounter: enc,
        effectiveDateTime: fhirDateTime(ak.waktu),
        issued: fhirDateTime(ak.waktu),
        valueCodeableConcept: { coding: [{ system: CS.snomed, code: sp.code, display: sp.display }], text: sp.text ?? opsi },
      }));
    }
  }

  // ---- §7 Goal ------------------------------------------------------------------------------
  for (const t of L.tujuan ?? []) {
    const oleh = refNakes(t.nakes) ?? dpjp;
    c.add('kunjungan_terkode', t.id, clean({
      resourceType: 'Goal',
      lifecycleStatus: 'planned',
      category: [{ coding: [{ system: GOAL_CATEGORY, code: 'nursing', display: 'Nursing' }] }],
      description: { coding: [coding(t.sistem, t.kode, t.display)], text: t.teks || undefined },
      subject,
      startDate: String(t.waktu ?? '').slice(0, 10) || undefined,
      addresses: condRefs.length ? condRefs.map((r) => ({ reference: r.reference })) : undefined,
      expressedBy: oleh ?? undefined,
    }));
  }

  // ---- §14 RiskAssessment -------------------------------------------------------------------
  for (const t of L.risiko ?? []) {
    const kual = RISIKO_KUALITATIF[t.kualitatif];
    if (!kual) {
      warnings.push(`Penilaian risiko "${t.display}" dilewati: tingkat risiko belum diisi`);
      continue;
    }
    c.add('kunjungan_terkode', t.id, clean({
      resourceType: 'RiskAssessment',
      status: 'final',
      code: { coding: [coding(t.sistem, t.kode, t.display)] },
      subject,
      encounter: enc,
      occurrenceDateTime: fhirDateTime(t.waktu),
      condition: condRefs[0] ? { reference: condRefs[0].reference } : undefined,
      performer: refNakes(t.nakes) ?? dpjp ?? undefined,
      prediction: [{
        outcome: t.luaran_kode ? { coding: [{ system: CS.snomed, code: t.luaran_kode, display: t.luaran_display }] } : undefined,
        qualitativeRisk: { coding: [{ system: RISK_PROB, code: t.kualitatif, display: kual }] },
      }],
      note: t.teks ? [{ text: t.teks }] : undefined,
    }));
  }

  // ---- §19 MedicationAdministration (eMAR) --------------------------------------------------
  const kat = k.jenis === 'RI' ? { code: 'inpatient', display: 'Inpatient' } : { code: 'outpatient', display: 'Outpatient' };
  let tanpaKfa = 0;
  for (const e of L.pemberian ?? []) {
    if (!e.kfa) {
      tanpaKfa++;
      continue;
    }
    const medId = `obat-emar-${e.id}`;
    const medication = clean({
      resourceType: 'Medication',
      id: medId,
      identifier: [{ system: SYS.medication(ctx.orgId), use: 'official', value: `EMAR-${e.id}` }],
      code: { coding: [{ system: CS.kfa, code: e.kfa, display: e.barang_nama }] },
      form: medForm(e.bentuk),
      status: 'active',
      extension: [{ url: EXT.medicationType, valueCodeableConcept: { coding: [{ system: CS.medicationType, code: 'NC', display: 'Non-compound' }] } }],
    });
    const rute = ruteAtcTeks(e.rute);
    const dose = dosisQuantity(e.dosis);
    const mrId = e.resep_item_id ? ctx.sentIds?.get(kunci('resep_item', e.resep_item_id, 'MedicationRequest')) : null;
    c.add('emar', e.id, clean({
      resourceType: 'MedicationAdministration',
      contained: [medication],
      status: 'completed',
      category: { coding: [{ system: MED_ADMIN_CAT, code: kat.code, display: kat.display }] },
      medicationReference: { reference: `#${medId}`, display: e.barang_nama },
      subject,
      context: enc,
      effectiveDateTime: fhirDateTime(e.waktu_beri),
      performer: refNakes(e.petugas) ? [{ actor: refNakes(e.petugas) }] : undefined,
      request: mrId ? { reference: `MedicationRequest/${mrId}` } : undefined,
      dosage: clean({
        text: e.dosis || undefined,
        route: rute ? { coding: [{ system: CS.atcRoute, code: rute.code, display: rute.display }] } : undefined,
        dose: dose ?? undefined,
      }),
    }));
  }
  if (tanpaKfa) warnings.push(`${tanpaKfa} pemberian obat (eMAR) dilewati: obat belum punya kode KFA`);

  // ---- §23 Pemulangan: Observation kriteria + CarePlan ------------------------------------
  const rp = L.rencanaPulang;
  if (rp?.data) {
    const performer = refNakes(rp.penulis) ?? dpjp;
    const terisi = KRITERIA_PULANG.filter((x) => ya(rp.data[x.key]) || tidak(rp.data[x.key]));
    const yaList = KRITERIA_PULANG.filter((x) => ya(rp.data[x.key]));
    const obsKriteria = (key, cd) =>
      c.add(`rencana_pulang:${cd.code}`, rp.id, clean({
        resourceType: 'Observation',
        status: 'final',
        category: [{ coding: [{ system: CS.obsCategory, code: 'survey', display: 'Survey' }] }],
        code: { coding: [{ system: KEMKES_CT, code: 'OC000055', display: 'Kriteria Pasien yang dilakukan Rencana Pemulangan' }] },
        subject,
        performer: performer ? [performer] : undefined,
        encounter: enc,
        effectiveDateTime: fhirDateTime(rp.waktu),
        issued: fhirDateTime(rp.waktu),
        valueCodeableConcept: { coding: [cd] },
      }));
    if (yaList.length) for (const x of yaList) obsKriteria(x.key, x.coding);
    else if (terisi.length === KRITERIA_PULANG.length) obsKriteria('tidak', TIDAK_MASUK_KRITERIA);
    else warnings.push('Kriteria rencana pemulangan belum lengkap diisi — Observation kriteria tidak dikirim');

    const isi = [
      rp.data.estimasi_pulang ? `Estimasi pulang: ${rp.data.estimasi_pulang}` : null,
      rp.data.transportasi ? `Transportasi: ${rp.data.transportasi}` : null,
      daftar(rp.data.edukasi).length ? `Edukasi: ${daftar(rp.data.edukasi).join(', ')}` : null,
      teksIsi(rp.data.catatan),
    ].filter(Boolean).join('; ');
    if (isi) {
      if (!performer) warnings.push('Rencana pemulangan dilewati: penulis/DPJP belum memiliki IHS');
      else c.add('asesmen_rencana_pulang', rp.id, carePlanPulang({ subject, enc, author: performer, waktu: rp.waktu, deskripsi: isi }));
    }
  }
  const mpp = L.mpp;
  if (mpp && (mpp.rencana_pulang?.length || teksIsi(mpp.rencana) || mpp.estimasi_pulang)) {
    const author = refNakes(mpp.penulis) ?? dpjp;
    const isi = [
      mpp.estimasi_pulang ? `Estimasi pulang: ${mpp.estimasi_pulang}` : null,
      mpp.rencana_pulang?.length ? `Kebutuhan pasca rawat: ${mpp.rencana_pulang.join(', ')}` : null,
      teksIsi(mpp.rencana) ? `Rencana MPP: ${teksIsi(mpp.rencana)}` : null,
    ].filter(Boolean).join('; ');
    if (!author) warnings.push('Rencana pulang MPP dilewati: DPJP belum memiliki IHS');
    else c.add('mpp_rencana_pulang', mpp.id, carePlanPulang({ subject, enc, author, waktu: mpp.waktu, deskripsi: isi }));
  }

  return { bundle: c.entries.length ? bundleOf(c.entries) : null, meta: c.meta, warnings, missing };
}

function carePlanPulang({ subject, enc, author, waktu, deskripsi }) {
  return clean({
    resourceType: 'CarePlan',
    status: 'active',
    intent: 'plan',
    category: [{ coding: [{ system: CS.snomed, code: '736372004', display: 'Discharge care plan' }] }],
    title: 'Rencana Pemulangan Pasien',
    description: deskripsi.slice(0, 4000),
    subject,
    encounter: enc,
    created: fhirDateTime(waktu),
    author,
  });
}
