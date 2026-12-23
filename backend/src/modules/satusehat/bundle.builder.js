/**
 * PEMBANGUN RESOURCE & BUNDLE FHIR R4 untuk SATUSEHAT — fungsi MURNI (tanpa
 * database), sehingga mudah diuji (tests/satusehat-bundle.test.js,
 * tests/satusehat-resource.test.js).
 *
 * Rujukan format (resmi, dicek 2026-11 — lihat docs/SATUSEHAT.md):
 *   - Playbook Rawat Jalan  https://satusehat.kemkes.go.id/platform/docs/id/interoperability/rme-rawat-jalan/
 *   - Playbook IGD          https://satusehat.kemkes.go.id/platform/docs/id/interoperability/igd/
 *   - Playbook Rawat Inap   https://satusehat.kemkes.go.id/platform/docs/id/interoperability/rawat-inap-new/
 *   - Kefarmasian           https://satusehat.kemkes.go.id/platform/docs/id/interoperability/kefarmasian/
 *   - Koleksi Postman resmi "SATUSEHAT PUBLIC" (01 RJ, 02 RI, 03 IGD, 04 Farmasi, 49 Kelahiran)
 *
 * SIKLUS ENCOUNTER (fase ENCOUNTER, lihat satusehat.service.js):
 *   RJ  : POST arrived → PUT in-progress → PUT finished (+diagnosis)
 *   IGD : POST arrived → PUT triaged → PUT in-progress → PUT finished
 *   RI  : POST in-progress → PUT finished
 *   Bila Encounter belum pernah terkirim saat pasien pulang (mis. IHS pasien baru
 *   didapat belakangan), fase INTI mengirim Encounter "finished" lengkap di dalam
 *   bundle transaksi (pola "Bundle" resmi; hanya POST di dalam bundle).
 *
 * Fase kiriman klinis (bundle transaksi terpisah — semua-atau-tidak-sama-sekali,
 * agar satu obat tanpa KFA tidak membatalkan Encounter):
 *   INTI      Condition (ICD-10) + Observation TTV (LOINC) + Procedure (ICD-9-CM) [+ Encounter]
 *   LAB       ServiceRequest + Specimen + Observation + DiagnosticReport
 *   RADIOLOGI ServiceRequest (+ACSN) + Observation (imaging) + DiagnosticReport
 *   OBAT      MedicationRequest + MedicationDispense (Medication "contained")
 *   ALERGI    AllergyIntolerance
 *   RESUME    Composition (resume medis)
 *
 * Setiap builder fase menerima `data` (hasil satusehat.data.js) dan `ctx`:
 *   ctx.orgId       Organization ID RS
 *   ctx.sent        Set "entitas:id:ResourceType" yang SUDAH terkirim (idempotensi)
 *   ctx.sentIds     Map kunci di atas → ID resource di SATUSEHAT
 *   ctx.encounterId ID Encounter di SATUSEHAT (fase selain INTI wajib punya)
 * dan mengembalikan { bundle, meta[], warnings[], missing[] }.
 *   meta[i] menjelaskan entry ke-i (dipakai untuk menyimpan ID hasil kiriman).
 */
import { parseAngkaKlinis } from '../../core/standar/uang.js';
import { CS, EXT, PROFILE, SYS, administrativeCode, fhirDate, fhirDateTime, kelasLayanan, selisihMenit, uuid, xhtml } from './fhir.util.js';
import { pesanTanpaIhs } from './builders/fhir-dasar.js';
import { buildKlinisLanjut } from './builders/klinis-lanjut.js';
// Use case program paket B2 (SMPK, Data Kelahiran, INC/Neonatus/SHK, Gigi, MCU, TB/HIV, registri KJSU).
import { FASE_USECASE } from './builders/usecase-dasar.js';
import { buildSmpk } from './builders/smpk.js';
import { buildKelahiran, buildKia } from './builders/kelahiran.js';
import { buildKiaLanjut, identifierKiaEncounter } from './builders/kia-lanjut.js';
import { buildGigi } from './builders/gigi.js';
import { buildMcu } from './builders/mcu.js';
import { buildProgram } from './builders/program.js';
import { buildRegistri } from './builders/registri.js';

// ---- Tanda vital → LOINC ----------------------------------------------------
// unit (teks) & code (UCUM) mengikuti tabel Playbook Rawat Jalan bagian Pemeriksaan Fisik.
// SpO2 59408-5 belum ada contoh resmi SATUSEHAT → kode LOINC standar HL7 vital signs.
export const VITAL_LOINC = [
  { key: 'sistolik', code: '8480-6', display: 'Systolic blood pressure', unit: 'mm[Hg]', ucum: 'mm[Hg]' },
  { key: 'diastolik', code: '8462-4', display: 'Diastolic blood pressure', unit: 'mm[Hg]', ucum: 'mm[Hg]' },
  { key: 'nadi', code: '8867-4', display: 'Heart rate', unit: 'beats/min', ucum: '/min' },
  { key: 'respirasi', code: '9279-1', display: 'Respiratory rate', unit: 'breaths/min', ucum: '/min' },
  { key: 'suhu', code: '8310-5', display: 'Body temperature', unit: 'C', ucum: 'Cel' },
  { key: 'spo2', code: '59408-5', display: 'Oxygen saturation in Arterial blood by Pulse oximetry', unit: '%', ucum: '%' },
  { key: 'berat_badan', code: '29463-7', display: 'Body weight', unit: 'kg', ucum: 'kg' },
  { key: 'tinggi_badan', code: '8302-2', display: 'Body height', unit: 'cm', ucum: 'cm' },
];

export const ENCOUNTER_CLASS = {
  RJ: { code: 'AMB', display: 'ambulatory' },
  IGD: { code: 'EMER', display: 'emergency' },
  RI: { code: 'IMP', display: 'inpatient encounter' },
};

/**
 * Kelas Encounter sebuah kunjungan. Telekonsultasi (cara masuk TELEKONSULTASI) tetap "AMB" — satu-satunya kode
 * yang didokumentasikan Panduan SATUSEHAT Resume Medis Rawat Jalan — kecuali pengaturan telekonsultasi
 * `kelas_encounter_satusehat` = "VR" (virtual, HL7 v3 ActCode) diisi ke `k.kelas_encounter_tele` oleh pemuat data.
 */
export function kelasEncounter(k) {
  if (k?.jenis === 'RJ' && k.cara_masuk === 'TELEKONSULTASI' && k.kelas_encounter_tele === 'VR') return { code: 'VR', display: 'virtual' };
  return ENCOUNTER_CLASS[k?.jenis] ?? ENCOUNTER_CLASS.RJ;
}

/** Status kunjungan SIMRS → status Encounter FHIR (lihat kunjungan.helpers.js STATUS_FHIR). */
export function statusEncounter(jenis, statusKunjungan) {
  if (statusKunjungan === 'BATAL') return 'cancelled';
  if (statusKunjungan === 'SELESAI') return 'finished';
  if (jenis === 'RI') return 'in-progress'; // RI: POST langsung "in-progress" (playbook RI)
  if (statusKunjungan === 'DILAYANI') return 'in-progress';
  if (statusKunjungan === 'TRIASE' && jenis === 'IGD') return 'triaged';
  return 'arrived';
}

/** Cara pulang SIMRS → hospitalization.dischargeDisposition (HL7 discharge-disposition). */
export const DISCHARGE = {
  ATAS_PERSETUJUAN: { code: 'home', display: 'Home', text: 'Pulang atas persetujuan dokter' },
  KONTROL: { code: 'home', display: 'Home', text: 'Pulang, kontrol ulang sesuai jadwal' },
  APS: { code: 'aadvice', display: 'Left against advice', text: 'Pulang atas permintaan sendiri (APS)' },
  MELARIKAN_DIRI: { code: 'aadvice', display: 'Left against advice', text: 'Pasien meninggalkan RS tanpa persetujuan (melarikan diri)' },
  DIRUJUK: { code: 'oth', display: 'Other', text: 'Dirujuk ke fasilitas kesehatan lain' },
  DIRAWAT: { code: 'oth', display: 'Other', text: 'Dilanjutkan rawat inap' },
  MENINGGAL: { code: 'exp', display: 'Expired', text: 'Meninggal dunia' },
};

const ref = (type, id, display) => ({ reference: `${type}/${id}`, ...(display ? { display } : {}) });
const key = (entitas, id, type) => `${entitas}:${id}:${type}`;

function newCollector(ctx) {
  const entries = [];
  const meta = [];
  return {
    entries,
    meta,
    /** Tambah resource bila belum pernah terkirim. Kembalikan referensi (urn:uuid atau ID lama). */
    add(entitas, entitasId, resource) {
      const k = key(entitas, entitasId, resource.resourceType);
      if (ctx.sent?.has(k)) return { reference: `${resource.resourceType}/${ctx.sentIds?.get(k) ?? ''}`, skipped: true };
      const fullUrl = `urn:uuid:${uuid()}`;
      entries.push({ fullUrl, resource, request: { method: 'POST', url: resource.resourceType } });
      meta.push({ entitas, entitas_id: entitasId, resourceType: resource.resourceType, fullUrl });
      return { reference: fullUrl };
    },
  };
}

const bundleOf = (entries) => ({ resourceType: 'Bundle', type: 'transaction', entry: entries });

/**
 * Hapus kunci bernilai undefined/null (agar JSON & pembanding test bersih). FHIR JSON
 * melarang nilai `null` (mis. waktu kosong dari fhirDateTime → "authoredOn": null ditolak validator).
 */
function clean(obj) {
  if (Array.isArray(obj)) return obj.map(clean);
  if (obj && typeof obj === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(obj)) if (v !== undefined && v !== null) out[k] = clean(v);
    return out;
  }
  return obj;
}

/** Prasyarat umum: pasien & Organization. */
function basePrereq(data, ctx, missing) {
  if (!ctx.orgId) missing.push('Organization ID SATUSEHAT belum diisi (Konsol Sistem → Integrasi)');
  if (!data.pasien?.ihs) missing.push(pesanTanpaIhs(data.pasien));
}

function encounterRef(ctx, missing) {
  if (!ctx.encounterId) {
    missing.push('Encounter kunjungan belum terkirim (fase INTI/ENCOUNTER harus berhasil dulu)');
    return null;
  }
  return ref('Encounter', ctx.encounterId);
}

const patientRef = (data) => ref('Patient', data.pasien.ihs, data.pasien.nama);
const practRef = (p) => (p?.ihs ? ref('Practitioner', p.ihs, p.nama) : null);

// =============================================================================
// ENCOUNTER
// =============================================================================
/** Prasyarat minimal Encounter (dipakai fase ENCOUNTER & INTI). */
export function encounterPrereq(data, ctx) {
  const missing = [];
  basePrereq(data, ctx, missing);
  if (!data.dokter?.ihs) missing.push(`DPJP ${data.dokter?.nama ?? '(belum ditentukan)'} belum memiliki IHS Practitioner (Master → Tenaga Kesehatan → Cari IHS)`);
  if (!encounterLocations(data).length) missing.push('Unit/kamar kunjungan belum dipetakan ke Location SATUSEHAT (SATUSEHAT → Mapping → Lokasi)');
  return missing;
}

/** Daftar lokasi Encounter: RI = riwayat bed (kamar), lainnya = unit. */
function encounterLocations(data) {
  if (data.kunjungan?.jenis === 'RI' && data.locations?.length) return data.locations.filter((l) => l.id);
  return data.location?.id ? [data.location] : [];
}

/** Urutan langkah status per jenis layanan beserta waktunya. */
function encounterSteps(k) {
  const mulai = k.waktu_mulai ?? k.waktu_daftar;
  if (k.jenis === 'RI') return [['in-progress', mulai], ['finished', k.waktu_selesai]];
  const steps = [['arrived', k.waktu_daftar]];
  if (k.jenis === 'IGD' && k.waktu_triase) steps.push(['triaged', k.waktu_triase]);
  steps.push(['in-progress', mulai], ['finished', k.waktu_selesai]);
  return steps;
}

/**
 * Bangun resource Encounter untuk status tertentu (tanpa `id`; pemanggil
 * menambahkan `id` untuk PUT).
 * @param {object} data hasil loadKunjunganData
 * @param {{ orgId: string }} ctx
 * @param {{ status?: string, diagnosis?: {reference:string, display?:string}[] }} [opt]
 * @returns {{ resource: object, warnings: string[] }}
 */
export function buildEncounter(data, ctx, opt = {}) {
  const k = data.kunjungan;
  const warnings = [];
  const status = opt.status ?? statusEncounter(k.jenis, k.status);
  const all = encounterSteps(k);
  let steps;
  let akhir = null; // waktu berakhir (finished/cancelled)
  if (status === 'cancelled') {
    // Batal hanya mungkin sebelum dilayani (TERDAFTAR/MENUNGGU/TRIASE) → riwayat: arrived [→ triaged] → cancelled.
    const batalAt = k.waktu_selesai ?? k.waktu_daftar;
    const sebelum = all.filter(([s]) => s === all[0][0] || s === 'triaged');
    steps = [...sebelum, ['cancelled', batalAt]];
    akhir = batalAt;
  } else {
    const idx = all.findIndex(([s]) => s === status);
    steps = all.slice(0, (idx < 0 ? 0 : idx) + 1);
    if (status === 'finished') akhir = k.waktu_selesai;
  }
  const statusHistory = steps.map(([s, t], i) => {
    const next = steps[i + 1]?.[1];
    const end = next ?? (s === 'finished' || s === 'cancelled' ? t : undefined);
    return { status: s, period: clean({ start: fhirDateTime(t), end: end ? fhirDateTime(end) : undefined }) };
  });

  const cls = kelasEncounter(k);
  const dpjp = practRef(data.dokter);
  const locs = encounterLocations(data).map((l, i, arr) => {
    let ext;
    if (k.jenis === 'RI') {
      const kl = kelasLayanan(l.kelas);
      if (kl) {
        ext = [
          {
            url: EXT.serviceClass,
            extension: [
              { url: 'value', valueCodeableConcept: { coding: [{ system: CS.serviceClassInpatient, code: kl.code, display: kl.display }] } },
              { url: 'upgradeClassIndicator', valueCodeableConcept: { coding: [{ system: CS.upgradeClass, code: 'kelas-tetap', display: 'Kelas Tetap Perawatan' }] } },
            ],
          },
        ];
      } else {
        warnings.push(`Kelas perawatan "${l.kelas?.nama ?? '-'}" tidak dapat dipetakan ke kelas layanan SATUSEHAT (1/2/3/VIP/VVIP)`);
      }
    } else {
      ext = [{ url: EXT.serviceClass, extension: [{ url: 'value', valueCodeableConcept: { coding: [{ system: CS.serviceClassOutpatient, code: 'reguler', display: 'Kelas Reguler' }] } }] }];
    }
    const start = l.masuk_at ?? steps[0][1];
    const end = l.keluar_at ?? (i === arr.length - 1 ? akhir : null);
    return clean({
      location: ref('Location', l.id, l.nama),
      period: { start: fhirDateTime(start), end: end ? fhirDateTime(end) : undefined },
      extension: ext,
    });
  });

  const enc = {
    resourceType: 'Encounter',
    // + identifier kunjungan ANC (K1M/K1A/K2..K6) / nifas (KF1..KF4) bila use case ANC_PNC aktif.
    identifier: [{ system: SYS.encounter(ctx.orgId), value: k.no_registrasi }, ...identifierKiaEncounter(data)],
    status,
    class: { system: CS.actCode, code: cls.code, display: cls.display },
    subject: patientRef(data),
    participant: dpjp ? [{ type: [{ coding: [{ system: CS.participationType, code: 'ATND', display: 'attender' }] }], individual: dpjp }] : undefined,
    period: { start: fhirDateTime(steps[0][1]), end: akhir ? fhirDateTime(akhir) : undefined },
    location: locs,
    statusHistory,
    serviceProvider: ref('Organization', ctx.orgId),
  };
  // SMPK v1.5 Tabel 4: pasien meninggal saat tiba (DoA) → serviceType 85 Death Service Information +
  // reasonCode SNOMED 63238001 (DoA dari triase IGD atau SMPK).
  if (data.useCase?.smpk?.doa || (data.triase ?? []).some((t) => t.data?.doa === true || t.data?.doa === 'true')) {
    enc.serviceType = { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/service-type', code: '85', display: 'Death Service Information' }] };
    enc.reasonCode = [{ coding: [{ system: CS.snomed, code: '63238001', display: 'Dead on arrival at hospital' }] }];
  }
  if (status === 'finished') {
    const menit = selisihMenit(steps[0][1], akhir);
    if (menit !== null) enc.length = { value: menit, unit: 'min', system: CS.ucum, code: 'min' };
    if (opt.diagnosis?.length) {
      enc.diagnosis = opt.diagnosis.map((d, i) => ({
        condition: clean({ reference: d.reference, display: d.display }),
        use: { coding: [{ system: CS.diagnosisRole, code: 'DD', display: 'Discharge diagnosis' }] },
        rank: i + 1,
      }));
    }
    const dd = DISCHARGE[k.cara_pulang];
    if (dd) enc.hospitalization = { dischargeDisposition: { coding: [{ system: CS.dischargeDisposition, code: dd.code, display: dd.display }], text: dd.text } };
  }
  return { resource: clean(enc), warnings };
}

/** Diagnosis urut: PRIMER dulu, lalu id. */
const urutDiagnosa = (list) => [...(list ?? [])].sort((a, b) => (a.tipe === 'PRIMER' ? -1 : b.tipe === 'PRIMER' ? 1 : a.id - b.id));

/** Referensi diagnosis Encounter dari Condition yang SUDAH terkirim (untuk PUT finished). */
export function diagnosisRefsFromSent(data, sentIds) {
  const out = [];
  for (const d of urutDiagnosa(data.diagnosa)) {
    const id = sentIds?.get(key('diagnosa', d.id, 'Condition'));
    if (id) out.push({ reference: `Condition/${id}`, display: `${d.kode} ${d.nama}` });
  }
  return out;
}

// =============================================================================
// FASE INTI
// =============================================================================
export function buildInti(data, ctx) {
  const warnings = [];
  const missing = encounterPrereq(data, ctx);
  const k = data.kunjungan;
  if (!k.waktu_selesai || k.status !== 'SELESAI') missing.push('Kunjungan belum selesai (pasien belum dipulangkan)');
  if (!data.diagnosa?.length) missing.push('Kunjungan belum memiliki diagnosis ICD-10');
  if (missing.length) return { bundle: null, meta: [], warnings, missing };

  const c = newCollector(ctx);
  const subject = patientRef(data);
  const dpjp = practRef(data.dokter);
  const encUrl = ctx.encounterId ? null : `urn:uuid:${uuid()}`;
  const encReference = ctx.encounterId ? `Encounter/${ctx.encounterId}` : encUrl;

  const condRefs = [];
  for (const d of urutDiagnosa(data.diagnosa)) {
    const r = c.add('diagnosa', d.id, {
      resourceType: 'Condition',
      clinicalStatus: { coding: [{ system: CS.conditionClinical, code: 'active', display: 'Active' }] },
      category: [{ coding: [{ system: CS.conditionCategory, code: 'encounter-diagnosis', display: 'Encounter Diagnosis' }] }],
      code: { coding: [{ system: CS.icd10, code: d.kode, display: d.nama }] },
      subject,
      encounter: { reference: encReference },
      onsetDateTime: fhirDateTime(k.waktu_mulai ?? k.waktu_daftar),
      recordedDate: fhirDateTime(d.created_at ?? k.waktu_selesai),
    });
    condRefs.push({ reference: r.reference, display: `${d.kode} ${d.nama}` });
  }

  if (!ctx.encounterId) {
    const { resource: enc, warnings: w } = buildEncounter(data, ctx, { status: 'finished', diagnosis: condRefs });
    warnings.push(...w);
    // Encounter di AWAL bundle dengan fullUrl yang sudah direferensikan.
    c.entries.unshift({ fullUrl: encUrl, resource: enc, request: { method: 'POST', url: 'Encounter' } });
    c.meta.unshift({ entitas: 'kunjungan', entitas_id: k.id, resourceType: 'Encounter', fullUrl: encUrl, status: 'finished' });
  }

  // Observation tanda vital.
  for (const t of data.ttv ?? []) {
    const performer = practRef(t.petugas) ?? dpjp;
    for (const v of VITAL_LOINC) {
      const val = t[v.key];
      if (val === null || val === undefined || val === '' || !Number.isFinite(Number(val))) continue;
      c.add(`tanda_vital:${v.code}`, t.id, clean({
        resourceType: 'Observation',
        status: 'final',
        category: [{ coding: [{ system: CS.obsCategory, code: 'vital-signs', display: 'Vital Signs' }] }],
        code: { coding: [{ system: CS.loinc, code: v.code, display: v.display }] },
        subject,
        performer: performer ? [performer] : undefined,
        encounter: { reference: encReference },
        effectiveDateTime: fhirDateTime(t.waktu),
        issued: fhirDateTime(t.waktu),
        valueQuantity: { value: Number(val), unit: v.unit, system: CS.ucum, code: v.ucum },
      }));
    }
  }

  // Procedure ICD-9-CM.
  for (const p of data.prosedur ?? []) {
    const performer = practRef(p.dokter) ?? dpjp;
    c.add('prosedur', p.id, clean({
      resourceType: 'Procedure',
      status: 'completed',
      code: { coding: [{ system: CS.icd9cm, code: p.kode, display: p.nama }] },
      subject,
      encounter: { reference: encReference },
      performedPeriod: { start: fhirDateTime(p.waktu), end: fhirDateTime(p.waktu) },
      performer: performer ? [{ actor: performer }] : undefined,
    }));
  }

  return { bundle: c.entries.length ? bundleOf(c.entries) : null, meta: c.meta, warnings, missing };
}

// =============================================================================
// FASE LAB & RADIOLOGI
// =============================================================================
const INTERP = { N: 'Normal', L: 'Low', H: 'High', LL: 'Critical low', HH: 'Critical high', A: 'Abnormal' };

/** Jenis spesimen (SNOMED CT) ditebak dari nama pemeriksaan; default darah. */
export function jenisSpesimen(nama) {
  const s = String(nama ?? '').toLowerCase();
  if (/urin/.test(s)) return { code: '122575003', display: 'Urine specimen' };
  if (/feses|tinja|faeces|stool/.test(s)) return { code: '119339001', display: 'Stool specimen' };
  if (/sputum|dahak|bta|tcm/.test(s)) return { code: '119334006', display: 'Sputum specimen' };
  if (/cairan otak|lcs|liquor/.test(s)) return { code: '258450006', display: 'Cerebrospinal fluid sample' };
  if (/swab|usap/.test(s)) return { code: '258529004', display: 'Throat swab' };
  return { code: '119297000', display: 'Blood specimen' };
}

/**
 * Satuan hasil lab (teks LIS/master) → kode UCUM. SATUSEHAT memvalidasi kode UCUM (RuleNumber 10012, uji sandbox:
 * "10³/µL" ditolak). Pola umum dinormalisasi (10³/µL → 10*3/uL, mEq/L → meq/L, mm/jam → mm/h); satuan yang
 * tidak bisa dipastikan → nilai + teks satuan tanpa system/code (tetap terbaca, tidak ditolak).
 */
const SUP = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9' };
export function ucumLab(satuan) {
  let u = String(satuan ?? '').trim();
  // Satuan mikroskopis/semikuantitatif lokal (per lapang pandang, +1/+2) bukan UCUM.
  if (!u || /lp[bk]?|lapang|^\+|positif|negatif/i.test(u)) return null;
  u = u.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, (c) => SUP[c]).replace(/[µμ]/g, 'u').replace(/\s+/g, '');
  u = u.replace(/^x?10(?:\^|e|\*)?(\d+)/i, '10*$1'); // 10³/µL, 10^3/uL, x10e9/L
  u = u.replace(/^meq\//i, 'meq/').replace(/jam$/i, 'h').replace(/detik$/i, 's').replace(/menit$/i, 'min');
  u = u.replace(/^(m?)IU\//, (m, p) => `${p}[IU]/`).replace(/^IU$/, '[IU]');
  if (/^mL\/menit$|^ml\/min$/i.test(u)) u = 'mL/min';
  return /^[A-Za-z0-9*.\/\[\]%{}-]+$/.test(u) && !/[{}]/.test(u) ? u : null;
}
export function quantityLab(value, satuan) {
  const code = ucumLab(satuan);
  if (code) return { value, unit: String(satuan).trim(), system: CS.ucum, code };
  return clean({ value, unit: satuan ? String(satuan).trim() : undefined });
}

export function buildPenunjang(data, ctx, jenis /* 'LAB' | 'RADIOLOGI' */) {
  const missing = [];
  const warnings = [];
  basePrereq(data, ctx, missing);
  const enc = encounterRef(ctx, missing);
  const orders = (data.orders ?? []).filter((o) => o.jenis === jenis);
  if (!orders.length) return { bundle: null, meta: [], warnings, missing: [] };
  for (const o of orders) for (const it of o.items) if (!it.loinc) missing.push(`Layanan "${it.layanan_nama}" belum punya kode LOINC (SATUSEHAT → Mapping → Layanan)`);
  if (missing.length) return { bundle: null, meta: [], warnings, missing };

  const c = newCollector(ctx);
  const subject = patientRef(data);
  const isLab = jenis === 'LAB';
  const org = ref('Organization', ctx.orgId);

  for (const o of orders) {
    const requester = practRef(o.dokter) ?? practRef(data.dokter);
    const performer = practRef(o.validator);
    const performers = [performer, org].filter(Boolean);
    for (const it of o.items) {
      const code = { coding: [{ system: CS.loinc, code: it.loinc, display: it.layanan_nama }], text: it.layanan_nama };
      const nomor = `${o.no_order}-${it.id}`;
      const identifier = [{ system: SYS.servicerequest(ctx.orgId), value: nomor }];
      if (!isLab) {
        // Accession number (ACSN, ≤ 16 karakter, dibuat saat order — imaging.acsn.js) — penghubung ke
        // ImagingStudy dari DICOM Router. Biasanya ServiceRequest sudah terkirim saat order diterima (N1-04).
        if (it.acsn) identifier.push({ use: 'usual', type: { coding: [{ system: CS.v2_0203, code: 'ACSN' }] }, system: SYS.acsn(ctx.orgId), value: it.acsn });
        else warnings.push(`Item radiologi "${it.layanan_nama}" (${nomor}) tanpa ACSN — ImagingStudy tidak dapat ditautkan`);
      }
      const sr = c.add('order_item', it.id, clean({
        resourceType: 'ServiceRequest',
        identifier,
        status: 'active',
        intent: 'original-order',
        priority: o.prioritas === 'CITO' ? 'stat' : 'routine',
        category: [
          isLab
            ? { coding: [{ system: CS.snomed, code: '108252007', display: 'Laboratory procedure' }] }
            : { coding: [{ system: CS.snomed, code: '363679005', display: 'Imaging' }] },
        ],
        code,
        subject,
        encounter: enc,
        occurrenceDateTime: fhirDateTime(o.waktu_order),
        authoredOn: fhirDateTime(o.waktu_order),
        requester: requester ?? undefined,
        // performer WAJIB (RuleNumber 10377, uji sandbox): validator ber-IHS, bila belum ada → Organization RS pelaksana.
        performer: [performer ?? org],
        reasonCode: o.diagnosa_klinis ? [{ text: o.diagnosa_klinis }] : undefined,
      }));

      let specimen = null;
      if (isLab) {
        const sp = jenisSpesimen(it.layanan_nama);
        specimen = c.add('order_item_specimen', it.id, {
          resourceType: 'Specimen',
          identifier: [{ system: SYS.specimen(ctx.orgId), value: nomor, assigner: org }],
          status: 'available',
          type: { coding: [{ system: CS.snomed, code: sp.code, display: sp.display }] },
          collection: { collectedDateTime: fhirDateTime(o.waktu_sampel ?? o.waktu_order) },
          subject,
          request: [{ reference: sr.reference }],
          receivedTime: fhirDateTime(o.waktu_sampel ?? o.waktu_order),
        });
      }

      const results = [];
      if (isLab) {
        for (const h of it.hasil ?? []) {
          if (!h.loinc) {
            warnings.push(`Parameter "${h.parameter_nama}" dilewati: belum punya kode LOINC`);
            continue;
          }
          // Format angka Indonesia sama dengan flag hasil (penunjang.service hitungFlag): "1.025" ditafsirkan
          // dengan acuan rentang parameter (berat jenis → 1,025; leukosit /µL → 10.500).
          const num = parseAngkaKlinis(String(h.nilai ?? ''), [h.rujukan_min, h.rujukan_max, h.kritis_min, h.kritis_max]);
          const numeric = h.tipe_hasil === 'ANGKA' && num !== null;
          const obs = c.add('hasil_lab', h.id, clean({
            resourceType: 'Observation',
            identifier: [{ system: SYS.observation(ctx.orgId), value: `${o.no_order}-${h.id}` }],
            status: 'final',
            category: [{ coding: [{ system: CS.obsCategory, code: 'laboratory', display: 'Laboratory' }] }],
            code: { coding: [{ system: CS.loinc, code: h.loinc, display: h.parameter_nama }] },
            subject,
            encounter: enc,
            performer: performers,
            specimen: specimen ? { reference: specimen.reference } : undefined,
            basedOn: [{ reference: sr.reference }],
            effectiveDateTime: fhirDateTime(o.waktu_sampel ?? o.waktu_order),
            issued: fhirDateTime(o.waktu_selesai ?? o.waktu_order),
            ...(numeric
              ? { valueQuantity: quantityLab(num, h.satuan) }
              : { valueString: String(h.nilai ?? '') }),
            interpretation: h.flag && INTERP[h.flag] ? [{ coding: [{ system: CS.interpretation, code: h.flag, display: INTERP[h.flag] }] }] : undefined,
            referenceRange: h.nilai_rujukan ? [{ text: h.nilai_rujukan }] : undefined,
          }));
          results.push({ reference: obs.reference });
        }
      } else {
        const teks = [it.hasil_teks, it.kesan ? `Kesan: ${it.kesan}` : null].filter(Boolean).join('\n');
        if (teks) {
          const obs = c.add('order_item_hasil', it.id, clean({
            resourceType: 'Observation',
            identifier: [{ system: SYS.observation(ctx.orgId), value: nomor }],
            status: 'final',
            category: [{ coding: [{ system: CS.obsCategory, code: 'imaging', display: 'Imaging' }] }],
            code,
            subject,
            encounter: enc,
            effectiveDateTime: fhirDateTime(o.waktu_order),
            issued: fhirDateTime(o.waktu_selesai ?? o.waktu_order),
            performer: performers,
            basedOn: [{ reference: sr.reference }],
            derivedFrom: it.imagingstudy_id ? [{ reference: `ImagingStudy/${it.imagingstudy_id}` }] : undefined,
            valueString: teks,
          }));
          results.push({ reference: obs.reference });
        }
      }

      c.add('order_item', it.id, clean({
        resourceType: 'DiagnosticReport',
        identifier: [{ system: SYS.diagnostic(ctx.orgId, isLab ? 'lab' : 'rad'), use: 'official', value: nomor }],
        status: 'final',
        category: [{ coding: [{ system: CS.v2_0074, code: isLab ? 'LAB' : 'RAD', display: isLab ? 'Laboratory' : 'Radiology' }] }],
        code,
        subject,
        encounter: enc,
        effectiveDateTime: fhirDateTime(o.waktu_sampel ?? o.waktu_order),
        issued: fhirDateTime(o.waktu_selesai ?? o.waktu_order),
        performer: performers,
        basedOn: [{ reference: sr.reference }],
        specimen: specimen ? [{ reference: specimen.reference }] : undefined,
        imagingStudy: !isLab && it.imagingstudy_id ? [{ reference: `ImagingStudy/${it.imagingstudy_id}` }] : undefined,
        result: results.length ? results : undefined,
        conclusion: !isLab ? [it.hasil_teks, it.kesan ? `Kesan: ${it.kesan}` : null].filter(Boolean).join('\n') || undefined : undefined,
      }));
    }
  }
  return { bundle: c.entries.length ? bundleOf(c.entries) : null, meta: c.meta, warnings, missing };
}

// =============================================================================
// FASE OBAT
// =============================================================================
const MED_CATEGORY = {
  RAWAT_JALAN: { code: 'outpatient', display: 'Outpatient' },
  IGD: { code: 'outpatient', display: 'Outpatient' },
  RAWAT_INAP: { code: 'inpatient', display: 'Inpatient' },
  PULANG: { code: 'discharge', display: 'Discharge' },
  BEBAS: { code: 'community', display: 'Community' },
};

/** Rute pemberian (teks bebas) → kode rute ATC WHO (http://www.whocc.no/atc). */
export function ruteAtc(teks) {
  const s = String(teks ?? '').toLowerCase().trim();
  if (!s) return null;
  if (/^(po|p\.o\.?|oral|per ?oral|diminum|minum)\b/.test(s) || s === 'oral') return { code: 'O', display: 'Oral' };
  if (/sublingual|sub ?lingual|\bsl\b/.test(s)) return { code: 'SL', display: 'Sublingual' };
  if (/inj|iv\b|i\.v|im\b|i\.m|sc\b|s\.c|intravena|intramuskular|subkutan|parenteral|infus/.test(s)) return { code: 'P', display: 'Parenteral' };
  if (/rekt|rect|supp/.test(s)) return { code: 'R', display: 'Rectal' };
  if (/vagin/.test(s)) return { code: 'V', display: 'Vaginal' };
  if (/nasal|hidung/.test(s)) return { code: 'N', display: 'Nasal' };
  if (/transdermal|patch|tempel/.test(s)) return { code: 'TD', display: 'Transdermal' };
  if (/inhal|nebul|hirup/.test(s)) return { code: 'Inhal', display: 'Inhalation' };
  return null;
}

/** Satuan obat → v3-orderableDrugForm (untuk quantity/doseQuantity). */
const DRUG_FORM = [
  [/^tab|tablet|kaplet/, 'TAB', 'Tablet'],
  [/^kap|caps/, 'CAP', 'Capsule'],
  [/sirup|syrup/, 'SYRUP', 'Syrup'],
  [/susp/, 'SUSP', 'Suspension'],
  [/salep|oint/, 'OINT', 'Ointment'],
  [/krim|cream/, 'CRM', 'Cream'],
  [/^gel/, 'GEL', 'Gel'],
  [/supp/, 'SUPP', 'Suppository'],
  [/tetes mata/, 'OPDROP', 'Ophthalmic Drops'],
  [/tetes|drop/, 'DROP', 'Drops'],
  // Kode diuji langsung ke sandbox SATUSEHAT (26-11-2026): POWD/IVSOL/SOL/INHLSOL diterima;
  // PWD, INJ, IVSOLN, AMP, SACH, BAG ditolak "Code not found" (RuleNumber 10348).
  [/puyer|bubuk|serbuk|powder|bungkus|sachet/, 'POWD', 'Powder'],
  [/infus|kolf/, 'IVSOL', 'Intravenous Solution'],
  [/inj|ampul|vial|flakon|^pen/, 'SOL', 'Solution'],
  [/nebul|inhal/, 'INHLSOL', 'Inhalant Solution'],
];
export function bentukSediaan(satuan) {
  const s = String(satuan ?? '').toLowerCase().trim();
  for (const [re, code, display] of DRUG_FORM) if (re.test(s)) return { code, display };
  return null;
}

/** Bentuk barang → medication-form Kemenkes (hanya kode yang terkonfirmasi di contoh resmi). */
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

/** Satuan takaran tertulis di signa → UCUM ("1x4 mg" → 4 mg, BUKAN 4 ampul). */
const UCUM_TAKARAN = { mg: 'mg', g: 'g', gr: 'g', gram: 'g', mcg: 'ug', ug: 'ug', 'µg': 'ug', ml: 'mL', cc: 'mL', iu: '[iU]', ui: '[iU]', unit: '[iU]' };

/** Signa "3x1", "3 x 1/2", "2×1 tab", "1x4 mg" → { frekuensi, dosis, satuan? } (satuan = kode UCUM bila takaran ditulis). */
export function parseSigna(signa) {
  const m = String(signa ?? '').toLowerCase().match(/(\d+)\s*[x×]\s*(\d+\/\d+|\d+(?:[.,]\d+)?|½)(?:\s*(mcg|µg|ug|mg|gram|gr|g|ml|cc|iu|ui|unit)(?![a-z]))?/);
  if (!m) return null;
  let dosis = m[2] === '½' ? 0.5 : m[2].includes('/') ? Number(m[2].split('/')[0]) / Number(m[2].split('/')[1]) : Number(m[2].replace(',', '.'));
  if (!Number.isFinite(dosis)) dosis = null;
  return { frekuensi: Number(m[1]), dosis, ...(m[3] ? { satuan: UCUM_TAKARAN[m[3]] } : {}) };
}

/**
 * Jumlah obat. Satuan kemasan ("Botol", "Tube") tidak punya kode → coba bentuk sediaan barang ("Sirup", "Salep").
 * Bila tetap tidak terpetakan, kirim nilai saja: SATUSEHAT menolak quantity dengan unit tanpa system
 * (RuleNumber 10348/10050 — ditemukan saat uji sandbox).
 */
export function quantityObat(value, satuan, bentuk) {
  const f = bentukSediaan(satuan) ?? bentukSediaan(bentuk);
  return f ? { value: Number(value), unit: f.code, system: CS.orderableDrugForm, code: f.code } : { value: Number(value) };
}

function dosageObat(it) {
  const s = parseSigna(it.signa);
  const f = bentukSediaan(it.satuan) ?? bentukSediaan(it.bentuk);
  // Rute kosong + sediaan oral (tablet/kapsul/sirup/puyer) → Oral.
  const rute = ruteAtc(it.rute) ?? (!it.rute && f && ['TAB', 'CAP', 'SYRUP', 'SUSP', 'POWD'].includes(f.code) ? { code: 'O', display: 'Oral' } : null);
  return clean({
    sequence: 1,
    text: it.signa || undefined,
    patientInstruction: it.signa || undefined,
    timing: s?.frekuensi ? { repeat: { frequency: s.frekuensi, period: 1, periodUnit: 'd' } } : undefined,
    route: rute ? { coding: [{ system: CS.atcRoute, code: rute.code, display: rute.display }] } : it.rute ? { text: it.rute } : undefined,
    doseAndRate:
      s?.dosis && (s.satuan || f)
        ? [{
            type: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/dose-rate-type', code: 'ordered', display: 'Ordered' }] },
            // Takaran tertulis ("1x4 mg") → kuantitas UCUM; selain itu jumlah sediaan (tablet/ampul) dalam kode bentuk sediaan.
            doseQuantity: s.satuan
              ? { value: s.dosis, unit: s.satuan, system: 'http://unitsofmeasure.org', code: s.satuan }
              : { value: s.dosis, unit: f.code, system: CS.orderableDrugForm, code: f.code },
          }]
        : undefined,
  });
}

export function buildObat(data, ctx) {
  const missing = [];
  const warnings = [];
  basePrereq(data, ctx, missing);
  const enc = encounterRef(ctx, missing);
  const reseps = data.reseps ?? [];
  if (!reseps.length) return { bundle: null, meta: [], warnings, missing: [] };
  if (missing.length) return { bundle: null, meta: [], warnings, missing };

  const c = newCollector(ctx);
  const subject = patientRef(data);
  const org = ref('Organization', ctx.orgId);

  for (const r of reseps) {
    const requester = practRef(r.dokter) ?? practRef(data.dokter);
    const apoteker = practRef(r.apoteker);
    if (!apoteker) warnings.push(`Resep ${r.no_resep}: apoteker penyerah belum memiliki IHS — MedicationDispense dikirim tanpa performer`);
    const cat = MED_CATEGORY[r.jenis] ?? MED_CATEGORY.RAWAT_JALAN;
    // Kelompokkan: non-racikan = 1 obat per item; racikan = 1 Medication (SD) per grup.
    const groups = new Map();
    for (const it of r.items) {
      const g = it.racikan_grup ? `R:${it.racikan_grup}` : `I:${it.id}`;
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(it);
    }
    let urut = 0;
    for (const [g, items] of groups) {
      const head = items[0];
      urut++;
      const tanpaKfa = items.filter((i) => !i.kfa);
      if (tanpaKfa.length) {
        warnings.push(`Resep ${r.no_resep}: ${tanpaKfa.map((i) => i.barang_nama).join(', ')} dilewati — belum punya kode KFA`);
        continue;
      }
      const racikan = g.startsWith('R:');
      const medType = racikan ? { code: 'SD', display: 'Gives of such doses' } : { code: 'NC', display: 'Non-compound' };
      const medId = `obat-${head.id}`;
      const medNama = racikan ? head.racikan_nama || `Racikan ${head.racikan_grup}` : head.barang_nama;
      // Medication "contained" (Playbook RJ v6.2+: Medication terpisah tidak lagi dipakai
      // untuk peresepan & pengeluaran obat).
      const medication = clean({
        resourceType: 'Medication',
        id: medId,
        identifier: [{ system: SYS.medication(ctx.orgId), use: 'official', value: `${r.no_resep}-${head.id}` }],
        ...(racikan
          ? {
              code: { text: medNama },
              ingredient: items.map((i) => ({ itemCodeableConcept: { coding: [{ system: CS.kfa, code: i.kfa, display: i.barang_nama }] }, isActive: true })),
            }
          : { code: { coding: [{ system: CS.kfa, code: head.kfa, display: head.barang_nama }] }, form: medForm(head.bentuk) }),
        status: 'active',
        extension: [{ url: EXT.medicationType, valueCodeableConcept: { coding: [{ system: CS.medicationType, ...medType }] } }],
      });
      const qty = racikan ? Number(head.racikan_jumlah ?? head.qty) : Number(head.qty);
      const given = racikan ? Number(head.racikan_jumlah ?? head.qty_diberikan ?? head.qty) : Number(head.qty_diberikan ?? head.qty);
      const satuan = racikan ? 'Bungkus' : head.satuan;
      const identifiers = [
        { system: SYS.prescription(ctx.orgId), use: 'official', value: r.no_resep },
        { system: SYS.prescriptionItem(ctx.orgId), use: 'official', value: `${r.no_resep}-${urut}` },
      ];
      const dosage = dosageObat({ ...head, satuan });
      const mr = c.add('resep_item', head.id, clean({
        resourceType: 'MedicationRequest',
        contained: [medication],
        identifier: identifiers,
        status: 'completed',
        intent: 'order',
        category: [{ coding: [{ system: CS.medReqCategory, code: cat.code, display: cat.display }] }],
        priority: 'routine',
        medicationReference: { reference: `#${medId}`, display: medNama },
        subject,
        encounter: enc,
        authoredOn: fhirDateTime(r.waktu_resep),
        requester: requester ?? undefined,
        dosageInstruction: [dosage],
        dispenseRequest: { quantity: quantityObat(qty, satuan, racikan ? null : head.bentuk), performer: org },
      }));
      c.add('resep_item', head.id, clean({
        resourceType: 'MedicationDispense',
        contained: [medication],
        identifier: identifiers,
        status: 'completed',
        category: { coding: [{ system: CS.medDispenseCategory, code: cat.code, display: cat.display }] },
        medicationReference: { reference: `#${medId}`, display: medNama },
        subject,
        context: enc,
        performer: apoteker ? [{ actor: apoteker }] : undefined,
        location: r.depo_location?.id ? ref('Location', r.depo_location.id, r.depo_location.nama) : undefined,
        authorizingPrescription: [{ reference: mr.reference }],
        quantity: quantityObat(given, satuan, racikan ? null : head.bentuk),
        whenPrepared: fhirDateTime(r.waktu_siap ?? r.waktu_serah),
        whenHandedOver: fhirDateTime(r.waktu_serah),
        dosageInstruction: [dosage],
      }));
    }
  }
  return { bundle: c.entries.length ? bundleOf(c.entries) : null, meta: c.meta, warnings, missing };
}

// =============================================================================
// FASE ALERGI & RESUME
// =============================================================================
/** Kategori alergi (medication/food/environment/biologic) dari teks bebas. */
export function kategoriAlergi(teks, cocokObat = false) {
  if (cocokObat) return 'medication';
  const s = String(teks ?? '').toLowerCase();
  if (/udang|kepiting|seafood|ikan|telur|susu|kacang|gandum|makan|cumi|kerang|ayam|daging|buah|cokelat|coklat/.test(s)) return 'food';
  if (/debu|dingin|serbuk|tungau|bulu|asap|cuaca|lateks|latex|gigitan|sengatan|plester/.test(s)) return 'environment';
  if (/darah|vaksin|serum/.test(s)) return 'biologic';
  return 'medication';
}

// Pemetaan alergi terstruktur (pasien_alergi, migrasi 650) → FHIR R4 / SATUSEHAT AllergyIntolerance.
export const ALERGI_KATEGORI = { OBAT: 'medication', MAKANAN: 'food', LINGKUNGAN: 'environment', BIOLOGIS: 'biologic' };
export const ALERGI_KLINIS = { AKTIF: ['active', 'Active'], TIDAK_AKTIF: ['inactive', 'Inactive'], SEMBUH: ['resolved', 'Resolved'] };
export const ALERGI_VERIFIKASI = {
  BELUM_TERKONFIRMASI: ['unconfirmed', 'Unconfirmed'],
  TERKONFIRMASI: ['confirmed', 'Confirmed'],
  DISANGKAL: ['refuted', 'Refuted'],
  SALAH_INPUT: ['entered-in-error', 'Entered in Error'],
};
export const ALERGI_KEPARAHAN = { RINGAN: 'mild', SEDANG: 'moderate', BERAT: 'severe' };
export const ALERGI_KRITIKALITAS = { RENDAH: 'low', TINGGI: 'high', TIDAK_DAPAT_DINILAI: 'unable-to-assess' };
/** Sistem kode alergen (dok. SATUSEHAT AllergyIntolerance): KFA (obat), WHO ATC (golongan), SNOMED CT, istilah klinis Kemkes. */
export const ALERGI_SISTEM = { KFA: CS.kfa, ATC: 'http://www.whocc.no/atc', SNOMED: CS.snomed, KEMKES: CS.kemkesClinicalTerm };
/**
 * Golongan obat ATC → SNOMED CT (substance). SATUSEHAT MENOLAK sistem ATC pada AllergyIntolerance.code
 * (RuleNumber 10078, uji sandbox 26-11-2026), jadi alergi golongan (master alergen_ref ber-ATC, tetap dipakai
 * CDSS reaksi silang) diterjemahkan saat dikirim. Setiap kode diverifikasi: ada di sandbox SATUSEHAT
 * DAN maknanya dicek di tx.fhir.org ($lookup).
 */
export const ATC_KE_SNOMED = {
  J01C: ['764146007', 'Penicillin'],
  J01D: ['373297006', 'Beta-lactam antibacterial'],
  J01DH: ['396345004', 'Carbapenem'],
  J01E: ['387406002', 'Sulfonamide'],
  J01F: ['372480009', 'Macrolide antibacterial'],
  J01M: ['372722000', 'Quinolone antibacterial'],
  J01G: ['14443002', 'Aminoglycoside antibacterial'],
  J01A: ['373206009', 'Tetracycline antibacterial'],
  M01A: ['372665008', 'Non-steroidal anti-inflammatory agent'],
  N02BA: ['387458008', 'Aspirin'],
  N02A: ['404642006', 'Opioid receptor agonist'],
  V08A: ['426722004', 'Iodinated contrast media'],
  N03AF: ['387222003', 'Carbamazepine'],
  N03AB: ['387220006', 'Phenytoin'],
  N03AA: ['373505007', 'Phenobarbital'],
  M04AA: ['387135004', 'Allopurinol'],
};
/** Coding alergen yang diterima SATUSEHAT (KFA / SNOMED / istilah Kemkes; ATC → SNOMED). null = tidak bisa dikirim. */
export function kodeAlergen(a) {
  if (!a?.kode) return null;
  if (a.kode_sistem === 'ATC') {
    const m = ATC_KE_SNOMED[String(a.kode).toUpperCase()];
    return m ? { system: CS.snomed, code: m[0], display: m[1] } : null;
  }
  const system = ALERGI_SISTEM[a.kode_sistem];
  return system ? { system, code: a.kode, display: a.kode_display ?? undefined } : null;
}

/** Satu baris pasien_alergi → resource AllergyIntolerance (murni). */
export function alergiResource(a, data, ctx, enc) {
  const [klinis, klinisDisp] = ALERGI_KLINIS[a.status_klinis] ?? ALERGI_KLINIS.AKTIF;
  const [verif, verifDisp] = ALERGI_VERIFIKASI[a.status_verifikasi] ?? ALERGI_VERIFIKASI.BELUM_TERKONFIRMASI;
  // SATUSEHAT menolak tanggal < 03-06-2014 → onset lebih lama dikirim sebagai onsetString.
  const tglOnset = a.onset_tanggal ? String(a.onset_tanggal).slice(0, 10) : null;
  const onset = tglOnset ? (tglOnset >= '2014-06-03' ? { onsetDateTime: tglOnset } : { onsetString: tglOnset }) : a.onset_teks ? { onsetString: a.onset_teks } : {};
  const catatan = [a.reaksi && !a.manifestasi_kode ? `Reaksi: ${a.reaksi}` : null, a.catatan].filter(Boolean).join(' — ');
  return clean({
    resourceType: 'AllergyIntolerance',
    identifier: [{ system: SYS.allergy(ctx.orgId), use: 'official', value: `A${a.id}` }],
    // FHIR R4: clinicalStatus TIDAK boleh ada bila verificationStatus = entered-in-error.
    clinicalStatus: verif === 'entered-in-error' ? undefined : { coding: [{ system: CS.allergyClinical, code: klinis, display: klinisDisp }] },
    verificationStatus: { coding: [{ system: CS.allergyVerification, code: verif, display: verifDisp }] },
    type: a.jenis === 'INTOLERANSI' ? 'intolerance' : 'allergy',
    category: [ALERGI_KATEGORI[a.kategori] ?? 'medication'],
    criticality: ALERGI_KRITIKALITAS[a.kritikalitas] ?? undefined,
    code: { coding: [clean(kodeAlergen(a))], text: a.nama_zat },
    patient: patientRef(data),
    encounter: enc,
    ...onset,
    recordedDate: fhirDateTime(a.created_at),
    recorder: practRef(data.dokter) ?? undefined,
    note: catatan ? [{ text: catatan.slice(0, 500) }] : undefined,
    reaction: a.manifestasi_kode
      ? [{
        manifestation: [{ coding: [{ system: CS.snomed, code: a.manifestasi_kode, display: a.manifestasi_display }], text: a.reaksi || undefined }],
        severity: ALERGI_KEPARAHAN[a.keparahan] ?? undefined,
      }]
      : undefined,
  });
}

/**
 * Fase ALERGI: satu AllergyIntolerance per baris pasien_alergi yang BERKODE dan belum terkirim
 * (idempoten per baris: entitas 'alergi'). Baris tanpa kode tidak dikirim (code wajib di SATUSEHAT)
 * → peringatan agar petugas melengkapi kode di panel Alergi. Baris SALAH_INPUT/DISANGKAL yang belum
 * pernah terkirim tidak dikirim.
 */
export function buildAlergi(data, ctx) {
  const rows = (data.alergi ?? []).filter((a) => !['SALAH_INPUT', 'DISANGKAL'].includes(a.status_verifikasi));
  if (!rows.length) return { bundle: null, meta: [], warnings: [], missing: [] };
  const missing = [];
  basePrereq(data, ctx, missing);
  const enc = encounterRef(ctx, missing);
  if (missing.length) return { bundle: null, meta: [], warnings: [], missing };
  const warnings = [];
  const tanpaKode = rows.filter((a) => !kodeAlergen(a));
  if (tanpaKode.length) warnings.push(`${tanpaKode.length} alergi belum berkode yang diterima SATUSEHAT (${tanpaKode.map((a) => a.nama_zat).join(', ')}) — tidak dikirim; lengkapi kode KFA/SNOMED di panel Alergi`);
  // recorder WAJIB di SATUSEHAT (RuleNumber 10375, uji sandbox) — tanpa IHS dokter, tahan sebagai prasyarat.
  if (tanpaKode.length === rows.length) return { bundle: null, meta: [], warnings, missing: [] };
  if (!practRef(data.dokter)) return { bundle: null, meta: [], warnings, missing: ['Dokter pencatat alergi belum memiliki IHS (AllergyIntolerance.recorder wajib)'] };
  const c = newCollector(ctx);
  for (const a of rows) {
    if (!kodeAlergen(a)) continue;
    c.add('alergi', a.id, alergiResource(a, data, ctx, enc));
  }
  return { bundle: c.entries.length ? bundleOf(c.entries) : null, meta: c.meta, warnings, missing: [] };
}

/** Tipe dokumen resume per jenis layanan (LOINC, sesuai playbook RJ/RI/IGD). */
export const RESUME_TYPE = {
  RJ: { code: '88645-7', display: 'Outpatient hospital Discharge summary', title: 'Resume Medis Rawat Jalan' },
  RI: { code: '34105-7', display: 'Hospital Discharge summary', title: 'Resume Medis Rawat Inap' },
  IGD: { code: '97663-9', display: 'Emergency medicine Emergency department Discharge summary', title: 'Resume Medis Gawat Darurat' },
};
/** Bagian resume (kunci form RESUME_MEDIS) → kode section LOINC. */
export const RESUME_SECTION = [
  ['indikasi_rawat', '10154-3', 'Chief complaint Narrative - Reported', 'Indikasi dirawat / alasan kunjungan'],
  ['ringkasan_riwayat', '10164-2', 'History of Present illness Narrative', 'Ringkasan riwayat & pemeriksaan fisik'],
  ['perjalanan_penyakit', '8648-8', 'Hospital course Narrative', 'Perjalanan penyakit'],
  ['kondisi_pulang', '10184-0', 'Hospital discharge physical findings Narrative', 'Kondisi saat pulang'],
  ['instruksi_pulang', '8653-8', 'Hospital Discharge instructions', 'Instruksi & edukasi pulang'],
  ['tanggal_kontrol', '18776-5', 'Plan of care note', 'Rencana kontrol'],
];

export function buildResume(data, ctx) {
  const missing = [];
  basePrereq(data, ctx, missing);
  const enc = encounterRef(ctx, missing);
  if (!data.resume) return { bundle: null, meta: [], warnings: [], missing: [] };
  if (!data.dokter?.ihs) missing.push('DPJP belum memiliki IHS (penulis resume)');
  if (missing.length) return { bundle: null, meta: [], warnings: [], missing };

  const d = data.resume.data ?? {};
  const section = RESUME_SECTION.filter(([k]) => d[k]).map(([k, code, display, title]) => ({
    title,
    code: { coding: [{ system: CS.loinc, code, display }] },
    text: { status: 'additional', div: `<div xmlns="http://www.w3.org/1999/xhtml">${xhtml(d[k])}</div>` },
  }));
  if (!section.length) return { bundle: null, meta: [], warnings: ['Resume medis kosong — tidak dikirim'], missing: [] };

  const t = RESUME_TYPE[data.kunjungan.jenis] ?? RESUME_TYPE.RJ;
  const c = newCollector(ctx);
  c.add('asesmen', data.resume.id, {
    resourceType: 'Composition',
    identifier: { system: SYS.composition(ctx.orgId), value: `RESUME-${data.kunjungan.no_registrasi}` },
    status: 'final',
    type: { coding: [{ system: CS.loinc, code: t.code, display: t.display }] },
    category: [{ coding: [{ system: CS.loinc, code: 'LP173421-1', display: 'Report' }] }],
    subject: patientRef(data),
    encounter: enc,
    date: fhirDateTime(data.resume.waktu),
    author: [practRef(data.dokter)],
    title: t.title,
    custodian: ref('Organization', ctx.orgId),
    section,
  });
  return { bundle: bundleOf(c.entries), meta: c.meta, warnings: [], missing: [] };
}

// =============================================================================
// MASTER: Organization sub-unit, Location, Patient bayi baru lahir
// =============================================================================
/** Organization sub-unit RS (type dept, partOf Organization induk). */
export function buildOrganizationUnit({ orgId, kode, nama, telepon, email }) {
  const telecom = [telepon && { system: 'phone', value: telepon, use: 'work' }, email && { system: 'email', value: email, use: 'work' }].filter(Boolean);
  return clean({
    resourceType: 'Organization',
    active: true,
    identifier: [{ use: 'official', system: SYS.organization(orgId), value: kode }],
    type: [{ coding: [{ system: CS.orgType, code: 'dept', display: 'Hospital Department' }] }],
    name: nama,
    telecom: telecom.length ? telecom : undefined, // FHIR: array tidak boleh kosong
    partOf: { reference: `Organization/${orgId}` },
  });
}

/**
 * Location unit / kamar.
 * @param {{ orgId:string, kode:string, nama:string, deskripsi?:string, physicalType:'wa'|'ro'|'bd'|'bu',
 *   managingOrganization?:string, partOf?:string, position?:{latitude:number, longitude:number}|null,
 *   kelas?:object|null, rawatInap?:boolean }} p
 */
export function buildLocation(p) {
  const PT = { wa: 'Ward', ro: 'Room', bd: 'Bed', bu: 'Building' };
  const kl = p.rawatInap ? kelasLayanan(p.kelas) : null;
  return clean({
    resourceType: 'Location',
    identifier: [{ system: SYS.location(p.orgId), value: p.kode }],
    status: 'active',
    name: p.nama,
    description: p.deskripsi ?? p.nama,
    mode: 'instance',
    physicalType: { coding: [{ system: CS.locationPhysical, code: p.physicalType, display: PT[p.physicalType] }] },
    position: p.position ? { longitude: Number(p.position.longitude), latitude: Number(p.position.latitude), altitude: 0 } : undefined,
    managingOrganization: { reference: `Organization/${p.managingOrganization ?? p.orgId}` },
    partOf: p.partOf ? { reference: `Location/${p.partOf}` } : undefined,
    extension: kl ? [{ url: EXT.locationServiceClass, valueCodeableConcept: { coding: [{ system: CS.serviceClassInpatient, code: kl.code, display: kl.display }] } }] : undefined,
  });
}

/**
 * Patient bayi baru lahir (identifier NIK ibu) — Use Case Data Kelahiran /
 * https://satusehat.kemkes.go.id/platform/docs/id/master-data/master-patient-index/pasien-bayi/
 * Wajib: identifier nik-ibu, name, birthDate, gender, multipleBirthInteger (0 = tunggal), address.
 */
export function buildNewbornPatient(b) {
  const adm = administrativeCode(b.kelurahan_kode, { rt: b.rt, rw: b.rw });
  return clean({
    resourceType: 'Patient',
    meta: { profile: [PROFILE.patient] },
    identifier: [
      { use: 'official', system: CS.nikIbu, value: b.nik_ibu },
      b.no_kk ? { use: 'official', system: CS.kk, value: b.no_kk } : undefined,
    ].filter(Boolean),
    active: true,
    name: [{ use: 'official', text: b.nama }],
    telecom: b.no_hp ? [{ system: 'phone', value: b.no_hp, use: 'mobile' }] : undefined,
    gender: b.jenis_kelamin === 'P' ? 'female' : 'male',
    birthDate: fhirDate(b.tanggal_lahir),
    deceasedBoolean: false,
    address: [{ use: 'home', line: [b.alamat || '-'], city: b.kota || undefined, postalCode: b.kode_pos || undefined, country: 'ID', extension: adm ? [adm] : undefined }],
    maritalStatus: { coding: [{ system: CS.maritalStatus, code: 'S', display: 'Never Married' }], text: 'Belum Kawin' },
    multipleBirthInteger: Number(b.kelahiran_ke ?? 0),
    contact: b.nama_ibu
      ? [{ relationship: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v2-0131', code: 'C', display: 'Emergency Contact' }] }], name: { use: 'official', text: b.nama_ibu }, telecom: b.no_hp ? [{ system: 'phone', value: b.no_hp, use: 'mobile' }] : undefined }]
      : undefined,
    communication: [{ language: { coding: [{ system: 'urn:ietf:bcp:47', code: 'id-ID', display: 'Indonesian' }], text: 'Indonesian' }, preferred: true }],
    extension: b.tempat_lahir ? [{ url: EXT.birthPlace, valueAddress: { city: b.tempat_lahir, country: 'ID' } }] : undefined,
  });
}

// =============================================================================
// FASE KLINIS — data klinis berkode (butuh master terminologi, migrasi 230)
//   Condition keluhan utama/penyerta & kondisi pulang · Observation triase CTAS &
//   sarana transportasi (IGD) · ClinicalImpression prognosis · CarePlan rencana
//   rawat & instruksi · Procedure edukasi · QuestionnaireResponse pengkajian resep
//   · NutritionOrder diet.
// Rujukan: Playbook RJ §3, §8–9, §17, §20, §21, §23, §26 dan Playbook IGD (triase).
// =============================================================================
const KEMKES = CS.kemkes;
const SISTEM_URL = { SNOMED: CS.snomed, LOINC: CS.loinc, KEMKES: CS.kemkes, KPTL: CS.kptl };
const coding = (sistem, kode, display) => ({ system: SISTEM_URL[sistem] ?? sistem, code: kode, display });

/** Kategori Condition per jenis data terkode. */
export const KATEGORI_CONDITION = {
  KELUHAN_UTAMA: { system: KEMKES, code: 'chief-complaint', display: 'Chief Complaint' },
  KELUHAN_PENYERTA: { system: CS.conditionCategory, code: 'problem-list-item', display: 'Problem List Item' },
  KONDISI_PULANG: { system: CS.conditionCategory, code: 'problem-list-item', display: 'Problem List Item' },
};

/** Level triase SIMRS (1–5) → jawaban CTAS LOINC (Observation 75910-0, Playbook IGD). */
export const TRIASE_CTAS = {
  1: { code: 'LA6112-2', display: '1', text: 'Level 1 — Resusitasi' },
  2: { code: 'LA6113-0', display: '2 or more', text: 'Level 2 — Emergensi' },
  3: { code: 'LA6114-8', display: '3', text: 'Level 3 — Urgen' },
  4: { code: 'LA6115-5', display: '4', text: 'Level 4 — Kurang urgen' },
  5: { code: 'LA10137-0', display: '5', text: 'Level 5 — Tidak urgen' },
};
const DOA = { system: CS.snomed, code: '63238001', display: 'Dead on arrival at hospital' };

/** Sarana transportasi kedatangan (Observation 74286-6). */
export const TRANSPORTASI = {
  AMBULANS: { system: CS.loinc, code: 'LA9315-8', display: 'Ground ambulance', text: 'Ambulans' },
  MOBIL: { system: CS.snomed, code: '71783008', display: 'Automobile', text: 'Mobil' },
  MOTOR: { system: CS.snomed, code: '90748009', display: 'Motorcycle', text: 'Sepeda motor' },
  LAINNYA: { system: CS.loinc, code: 'LA46-8', display: 'Other', text: 'Lainnya' },
};
/** Nilai transportasi dari data triase (pilihan eksplisit, atau "Ambulans" di cara datang). */
export function transportasiTriase(t) {
  const v = String(t?.data?.transportasi ?? '').toUpperCase();
  if (TRANSPORTASI[v]) return TRANSPORTASI[v];
  if (/ambulan/i.test(String(t?.cara_datang ?? ''))) return TRANSPORTASI.AMBULANS;
  return null;
}

/** Kategori CarePlan per jenis layanan (RJ & RI SNOMED; IGD kode Kemkes TK000068, Playbook IGD Tabel 10–11). */
export const KATEGORI_CAREPLAN = {
  RJ: { system: CS.snomed, code: '736271009', display: 'Outpatient care plan' },
  RI: { system: CS.snomed, code: '736353004', display: 'Inpatient care plan' },
  IGD: { system: KEMKES, code: 'TK000068', display: 'Emergency care plan' },
};

/** Keadaan pulang SIMRS → kondisi saat meninggalkan RS (bila klinisi tidak memilih eksplisit). */
export const KONDISI_PULANG_DEFAULT = {
  SEMBUH: { code: '268910001', display: "Patient's condition improved" },
  MEMBAIK: { code: '268910001', display: "Patient's condition improved" },
};

/** Butir telaah resep SIMRS → item Questionnaire Q0007 (Pengkajian Resep, Playbook RJ §17). */
export const Q0007 = [
  {
    linkId: '1', text: 'Persyaratan Administrasi', aspek: 'administratif',
    items: [
      ['1.1', 'identitas_pasien', 'Apakah nama, umur, jenis kelamin, berat badan dan tinggi badan pasien sudah sesuai?'],
      ['1.2', 'identitas_dokter', 'Apakah nama, nomor ijin, alamat dan paraf dokter sudah sesuai?'],
      ['1.3', 'tanggal_resep', 'Apakah tanggal resep sudah sesuai?'],
      ['1.4', 'ruang_asal', 'Apakah ruangan/unit asal resep sudah sesuai?'],
    ],
  },
  {
    linkId: '2', text: 'Persyaratan Farmasetik', aspek: 'farmasetik',
    items: [
      ['2.1', 'nama_kekuatan', 'Apakah nama obat, bentuk dan kekuatan sediaan sudah sesuai?'],
      ['2.2', 'jumlah', 'Apakah dosis dan jumlah obat sudah sesuai?'],
      ['2.3', 'stabilitas', 'Apakah stabilitas sudah sesuai?'],
      ['2.4', 'aturan_pakai', 'Apakah aturan dan cara penggunaan obat sudah sesuai?'],
    ],
  },
  {
    linkId: '3', text: 'Persyaratan Klinis', aspek: 'klinis',
    // [linkId, kunci checklist, pertanyaan, tipe] — 'coding' = Sesuai/Tidak Sesuai;
    // 'boolean' = ADA masalah? (checklist SIMRS bernilai true bila TIDAK ada masalah).
    items: [
      ['3.1', 'ketepatan', 'Apakah ketepatan indikasi, dosis, dan waktu penggunaan obat sudah sesuai?', 'coding'],
      ['3.2', 'duplikasi', 'Apakah terdapat duplikasi pengobatan?', 'boolean'],
      ['3.3', 'alergi', 'Apakah terdapat alergi dan reaksi obat yang tidak dikehendaki (ROTD)?', 'boolean'],
      ['3.4', 'kontraindikasi', 'Apakah terdapat kontraindikasi pengobatan?', 'boolean'],
      ['3.5', 'interaksi', 'Apakah terdapat dampak interaksi obat?', 'boolean'],
    ],
  },
];
const SESUAI = { system: CS.kemkesClinicalTerm, code: 'OV000052', display: 'Sesuai' };
const TIDAK_SESUAI = { system: CS.kemkesClinicalTerm, code: 'OV000053', display: 'Tidak Sesuai' };

/** Item QuestionnaireResponse dari checklist telaah (fungsi murni, diuji). */
export function itemTelaahResep(telaah, medReqRefs = []) {
  const out = [];
  for (const g of Q0007) {
    const nilai = telaah?.[g.aspek];
    if (!nilai || typeof nilai !== 'object') continue;
    const item = g.items
      .filter(([, k]) => typeof nilai[k] === 'boolean')
      .map(([linkId, k, text, tipe]) => ({
        linkId,
        text,
        answer: [tipe === 'boolean' ? { valueBoolean: !nilai[k] } : { valueCoding: nilai[k] ? SESUAI : TIDAK_SESUAI }],
      }));
    if (item.length) out.push({ linkId: g.linkId, text: g.text, item });
  }
  if (medReqRefs.length) out.push({ linkId: '4', text: 'Resep yang dikaji', answer: medReqRefs.map((r) => ({ valueReference: r })) });
  return out;
}

const tanggalValid = (s) => (/^\d{4}-\d{2}-\d{2}/.test(String(s ?? '')) ? String(s).slice(0, 10) : null);

export function buildKlinis(data, ctx) {
  const missing = [];
  const warnings = [];
  basePrereq(data, ctx, missing);
  const enc = encounterRef(ctx, missing);
  const k = data.kunjungan;
  const terkode = data.terkode ?? [];
  const adaData =
    terkode.length || data.triase?.length || data.rencana?.length || data.telaah?.length || data.diet?.length || KONDISI_PULANG_DEFAULT[k.keadaan_pulang];
  if (!adaData) return { bundle: null, meta: [], warnings, missing: [] };
  if (missing.length) return { bundle: null, meta: [], warnings, missing };

  const c = newCollector(ctx);
  const subject = patientRef(data);
  const dpjp = practRef(data.dokter);
  const condRefs = diagnosisRefsFromSent(data, ctx.sentIds).map((r) => ({ reference: r.reference, display: r.display }));

  // ---- Condition: keluhan utama, keluhan penyerta, kondisi saat pulang ----
  let adaKondisiPulang = false;
  for (const t of terkode.filter((x) => KATEGORI_CONDITION[x.jenis])) {
    if (t.jenis === 'KONDISI_PULANG') adaKondisiPulang = true;
    c.add('kunjungan_terkode', t.id, clean({
      resourceType: 'Condition',
      clinicalStatus: { coding: [{ system: CS.conditionClinical, code: 'active', display: 'Active' }] },
      category: [{ coding: [KATEGORI_CONDITION[t.jenis]] }],
      code: { coding: [coding(t.sistem, t.kode, t.display)], text: t.teks || undefined },
      subject,
      encounter: enc,
      onsetDateTime: t.jenis === 'KONDISI_PULANG' ? undefined : fhirDateTime(k.waktu_daftar),
      recordedDate: fhirDateTime(t.waktu),
      recorder: practRef(t.nakes) ?? dpjp ?? undefined,
    }));
  }
  const kpDefault = KONDISI_PULANG_DEFAULT[k.keadaan_pulang];
  if (!adaKondisiPulang && kpDefault && k.waktu_selesai) {
    c.add('kunjungan_kondisi_pulang', k.id, clean({
      resourceType: 'Condition',
      clinicalStatus: { coding: [{ system: CS.conditionClinical, code: 'active', display: 'Active' }] },
      category: [{ coding: [KATEGORI_CONDITION.KONDISI_PULANG] }],
      code: { coding: [{ system: CS.snomed, ...kpDefault }] },
      subject,
      encounter: enc,
      recordedDate: fhirDateTime(k.waktu_selesai),
      recorder: dpjp ?? undefined,
    }));
  }

  // ---- Observation triase & sarana transportasi (IGD) ----
  for (const t of data.triase ?? []) {
    const performer = practRef(t.petugas) ?? dpjp;
    const doa = t.data?.doa === true || t.data?.doa === 'true';
    const lv = TRIASE_CTAS[t.level];
    if (!doa && !lv) continue;
    c.add('triase', t.id, clean({
      resourceType: 'Observation',
      status: 'final',
      category: [{ coding: [{ system: CS.obsCategory, code: 'survey', display: 'Survey' }] }],
      code: { coding: [{ system: CS.loinc, code: '75910-0', display: 'Canadian triage and acuity scale [CTAS]' }] },
      subject,
      encounter: enc,
      performer: performer ? [performer] : undefined,
      effectiveDateTime: fhirDateTime(t.waktu),
      issued: fhirDateTime(t.waktu),
      valueCodeableConcept: doa ? { coding: [DOA], text: 'Meninggal saat tiba (DOA)' } : { coding: [{ system: CS.loinc, code: lv.code, display: lv.display }], text: lv.text },
    }));
    const tr = transportasiTriase(t);
    if (tr) {
      c.add('triase_transportasi', t.id, clean({
        resourceType: 'Observation',
        status: 'final',
        category: [{ coding: [{ system: CS.obsCategory, code: 'survey', display: 'Survey' }] }],
        code: { coding: [{ system: CS.loinc, code: '74286-6', display: 'Transport mode to hospital' }] },
        subject,
        encounter: enc,
        performer: performer ? [performer] : undefined,
        effectiveDateTime: fhirDateTime(t.waktu),
        issued: fhirDateTime(t.waktu),
        valueCodeableConcept: { coding: [{ system: tr.system, code: tr.code, display: tr.display }], text: tr.text },
      }));
    }
  }

  // ---- ClinicalImpression prognosis ----
  for (const t of terkode.filter((x) => x.jenis === 'PROGNOSIS')) {
    const assessor = practRef(t.nakes) ?? dpjp;
    c.add('kunjungan_terkode', t.id, clean({
      resourceType: 'ClinicalImpression',
      identifier: [{ system: SYS.clinicalImpression(ctx.orgId), use: 'official', value: `PROG-${k.no_registrasi}-${t.id}` }],
      status: 'completed',
      code: { coding: [{ system: CS.snomed, code: '20481000', display: 'Determination of prognosis' }] },
      description: 'Prognosis pasien',
      subject,
      encounter: enc,
      effectiveDateTime: fhirDateTime(t.waktu),
      date: fhirDateTime(t.waktu),
      assessor: assessor ?? undefined,
      problem: condRefs.length ? condRefs : undefined,
      summary: t.teks || undefined,
      prognosisCodeableConcept: [{ coding: [coding(t.sistem, t.kode, t.display)] }],
    }));
  }

  // ---- CarePlan rencana rawat & instruksi medik/keperawatan ----
  const katCp = KATEGORI_CAREPLAN[k.jenis] ?? KATEGORI_CAREPLAN.RJ;
  for (const r of data.rencana ?? []) {
    const author = practRef(r.penulis) ?? dpjp;
    if (!author) {
      warnings.push(`${r.jenis === 'RENCANA' ? 'Rencana rawat' : 'Instruksi'} dilewati: penulis belum memiliki IHS`);
      continue;
    }
    c.add(r.entitas, r.id, clean({
      resourceType: 'CarePlan',
      status: 'active',
      intent: 'plan',
      category: [{ coding: [katCp] }],
      title: r.jenis === 'RENCANA' ? 'Rencana Rawat Pasien' : 'Instruksi Medik dan Keperawatan Pasien',
      description: String(r.teks).slice(0, 4000),
      subject,
      encounter: enc,
      created: fhirDateTime(r.waktu),
      author,
    }));
  }

  // ---- Procedure edukasi ----
  for (const t of terkode.filter((x) => x.jenis === 'EDUKASI')) {
    const performer = practRef(t.nakes) ?? dpjp;
    c.add('kunjungan_terkode', t.id, clean({
      resourceType: 'Procedure',
      status: 'completed',
      category: { coding: [{ system: CS.snomed, code: '409073007', display: 'Education' }], text: 'Edukasi' },
      code: { coding: [{ system: CS.kptl, code: '10913', display: 'Edukasi Kesehatan Individu' }, coding(t.sistem, t.kode, t.display)] },
      subject,
      encounter: enc,
      performedPeriod: { start: fhirDateTime(t.waktu), end: fhirDateTime(t.waktu) },
      performer: performer ? [{ actor: performer }] : undefined,
      note: t.teks ? [{ text: t.teks }] : undefined,
    }));
  }

  // ---- QuestionnaireResponse pengkajian (telaah) resep ----
  for (const r of data.telaah ?? []) {
    const author = practRef(r.apoteker);
    if (!author) {
      warnings.push(`Pengkajian resep ${r.no_resep} dilewati: apoteker penelaah belum memiliki IHS`);
      continue;
    }
    const mrRefs = (r.item_ids ?? [])
      .map((id) => ctx.sentIds?.get(key('resep_item', id, 'MedicationRequest')))
      .filter(Boolean)
      .map((id) => ({ reference: `MedicationRequest/${id}` }));
    const item = itemTelaahResep(r.telaah, mrRefs);
    if (!item.length) continue;
    c.add('resep_telaah', r.resep_id, clean({
      resourceType: 'QuestionnaireResponse',
      questionnaire: 'https://fhir.kemkes.go.id/Questionnaire/Q0007',
      status: 'completed',
      subject,
      encounter: enc,
      authored: fhirDateTime(r.waktu_telaah),
      author,
      source: subject,
      item,
    }));
  }

  // ---- NutritionOrder (diet) ----
  for (const d of data.diet ?? []) {
    const type = d.kode?.length
      ? [{ coding: d.kode.map((x) => ({ system: CS.snomed, code: x.kode, display: x.display })), text: d.jenis_nama || d.jenis_diet }]
      : [{ text: d.jenis_nama || d.jenis_diet }];
    if (!d.kode?.length) warnings.push(`Diet "${d.jenis_nama || d.jenis_diet}" belum dipetakan ke SNOMED (SATUSEHAT → Terminologi, subset DIET) — dikirim sebagai teks`);
    const instruksi = [
      d.bentuk_makanan ? `Bentuk: ${d.bentuk_makanan}` : null,
      d.kalori ? `${d.kalori} kkal/hari` : null,
      Array.isArray(d.waktu_makan) && d.waktu_makan.length ? `Waktu: ${d.waktu_makan.join(', ')}` : null,
      d.pantangan ? `Pantangan: ${d.pantangan}` : null,
      d.catatan || null,
    ].filter(Boolean).join('; ');
    c.add('diet_order', d.id, clean({
      resourceType: 'NutritionOrder',
      identifier: [{ system: SYS.nutritionOrder(ctx.orgId), use: 'official', value: `DIET-${d.id}` }],
      status: d.status === 'SELESAI' ? 'completed' : 'active',
      intent: 'order',
      patient: subject,
      encounter: enc,
      dateTime: fhirDateTime(d.created_at),
      orderer: practRef(d.pemesan) ?? dpjp ?? undefined,
      oralDiet: { type, instruction: instruksi || undefined },
      note: d.alergi ? [{ text: `Alergi makanan: ${d.alergi}` }] : undefined,
    }));
  }

  return { bundle: c.entries.length ? bundleOf(c.entries) : null, meta: c.meta, warnings, missing };
}

// =============================================================================
// FASE TINDAK_LANJUT — ServiceRequest rencana tindak lanjut (Playbook RJ §24–25):
//   rawat inap (737481003) + SPRI (kemkes inpatient-admission/spri), kontrol ulang
//   (185389009), rujukan eksternal (737492002); kategori 3457005 Patient referral.
// =============================================================================
const KATEGORI_RUJUK = { system: CS.snomed, code: '3457005', display: 'Patient referral' };
const LOKASI_TL = {
  OF: { system: CS.roleCode, code: 'OF', display: 'Outpatient facility' },
  HOSP: { system: CS.roleCode, code: 'HOSP', display: 'Hospital' },
  PC: { system: CS.roleCode, code: 'PC', display: 'Primary care clinic' },
};

export function buildTindakLanjut(data, ctx) {
  const missing = [];
  const warnings = [];
  basePrereq(data, ctx, missing);
  const enc = encounterRef(ctx, missing);
  const k = data.kunjungan;
  const tl = data.tindakLanjut ?? {};
  // Tanggal kontrol: resume medis, atau isian "Tanggal kontrol" dialog Pulangkan (kunjungan.catatan
  // "Kontrol ulang: YYYY-MM-DD") — pasien non-BPJS tidak punya surat kontrol VClaim.
  const tglKontrolPulang = /Kontrol ulang:\s*(\d{4}-\d{2}-\d{2})/.exec(String(k.catatan ?? ''))?.[1];
  const resumeKontrol = k.cara_pulang === 'KONTROL' ? tanggalValid(data.resume?.data?.tanggal_kontrol) ?? tanggalValid(tglKontrolPulang) : null;
  const ada = tl.rawatInap || tl.spri?.length || tl.kontrol?.length || tl.rujukan?.length || resumeKontrol;
  if (!ada) return { bundle: null, meta: [], warnings, missing: [] };
  if (!data.dokter?.ihs) missing.push('DPJP belum memiliki IHS (peminta ServiceRequest tindak lanjut)');
  if (missing.length) return { bundle: null, meta: [], warnings, missing };

  const c = newCollector(ctx);
  const subject = patientRef(data);
  const dpjp = practRef(data.dokter);
  const reasonReference = diagnosisRefsFromSent(data, ctx.sentIds).map((r) => ({ reference: r.reference, display: r.display }));
  const sr = (entitas, id, { identifier, category = KATEGORI_RUJUK, code, text, waktu, occurrence, performer, locationCode, instruksi, basedOn, reason }) =>
    c.add(entitas, id, clean({
      resourceType: 'ServiceRequest',
      identifier: [{ system: SYS.servicerequest(ctx.orgId), value: identifier }],
      status: 'active',
      intent: 'original-order',
      priority: 'routine',
      category: [{ coding: [category] }],
      code: { coding: [code], text },
      subject,
      encounter: enc,
      occurrenceDateTime: fhirDateTime(occurrence ?? waktu),
      authoredOn: fhirDateTime(waktu),
      requester: dpjp,
      performer: performer ? [performer] : [dpjp],
      locationCode: locationCode ? [{ coding: [locationCode] }] : undefined,
      reasonCode: reason ? [{ text: reason }] : undefined,
      reasonReference: reasonReference.length ? reasonReference : undefined,
      patientInstruction: instruksi || undefined,
      basedOn: basedOn ? [basedOn] : undefined,
    }));

  let srRanap = null;
  if (tl.rawatInap) {
    srRanap = sr('kunjungan_rawat_inap', k.id, {
      identifier: `TL-RI-${k.no_registrasi}`,
      code: { system: CS.snomed, code: '737481003', display: 'Inpatient care management' },
      text: `Rawat inap${tl.rawatInap.unit_nama ? ` di ${tl.rawatInap.unit_nama}` : ''}`,
      waktu: tl.rawatInap.waktu ?? k.waktu_selesai,
      locationCode: LOKASI_TL.HOSP,
    });
  }
  for (const s of tl.spri ?? []) {
    sr('bpjs_spri', s.id, {
      identifier: s.nomor,
      category: { system: CS.kemkes, code: 'inpatient-admission', display: 'Inpatient Admission' },
      code: { system: CS.kemkes, code: 'spri', display: 'Surat Perintah Rawat Inap' },
      text: `SPRI ${s.nomor}`,
      waktu: s.created_at ?? k.waktu_selesai,
      occurrence: tanggalValid(s.tanggal) ?? undefined,
      basedOn: srRanap && !srRanap.skipped ? { reference: srRanap.reference } : undefined,
    });
  }
  const kontrol = tl.kontrol ?? [];
  // Satu rencana kontrol per kunjungan: bila ServiceRequest kontrol dari resume / dialog pulang sudah
  // terkirim lebih dulu, surat kontrol BPJS yang terbit belakangan tidak dikirim sebagai SR kedua.
  const kontrolSudahDilaporkan = ctx.sent?.has(key('kunjungan_kontrol', k.id, 'ServiceRequest'));
  for (const s of kontrolSudahDilaporkan ? [] : kontrol) {
    sr('bpjs_kontrol', s.id, {
      identifier: s.nomor,
      code: { system: CS.snomed, code: '185389009', display: 'Follow-up visit' },
      text: `Kontrol ulang${s.poli ? ` ke ${s.poli}` : ''} (surat kontrol ${s.nomor})`,
      waktu: s.created_at ?? k.waktu_selesai,
      occurrence: tanggalValid(s.tanggal) ?? undefined,
      locationCode: LOKASI_TL.OF,
    });
  }
  if (!kontrol.length && resumeKontrol) {
    sr('kunjungan_kontrol', k.id, {
      identifier: `TL-KONTROL-${k.no_registrasi}`,
      code: { system: CS.snomed, code: '185389009', display: 'Follow-up visit' },
      text: 'Kontrol ulang',
      waktu: k.waktu_selesai,
      occurrence: resumeKontrol,
      locationCode: LOKASI_TL.OF,
    });
  }
  for (const r of tl.rujukan ?? []) {
    sr('rujukan', r.id, {
      identifier: r.no_rujukan,
      code: { system: CS.snomed, code: '737492002', display: 'Outpatient care management' },
      text: `Rujukan ke ${r.faskes_nama}${r.poli_tujuan ? ` (${r.poli_tujuan})` : ''}`,
      waktu: r.tanggal_rujukan,
      // Faskes tujuan belum punya ID Organization SATUSEHAT di SIMRS → referensi berupa display.
      performer: { display: r.faskes_nama },
      locationCode: r.faskes_tipe === 'FKTP' ? LOKASI_TL.PC : LOKASI_TL.HOSP,
      reason: [r.diagnosa_kode, r.diagnosa_teks].filter(Boolean).join(' ') || undefined,
      instruksi: r.kondisi_saat_dirujuk || undefined,
    });
  }
  if ((tl.rujukan ?? []).length) warnings.push('Rujukan keluar dikirim dengan performer berupa nama faskes tujuan (ID Organization tujuan belum tersedia)');
  return { bundle: c.entries.length ? bundleOf(c.entries) : null, meta: c.meta, warnings, missing };
}

/** Peta fase → builder bundle. */
export const PHASES = {
  INTI: (d, c) => buildInti(d, c),
  LAB: (d, c) => buildPenunjang(d, c, 'LAB'),
  RADIOLOGI: (d, c) => buildPenunjang(d, c, 'RADIOLOGI'),
  OBAT: (d, c) => buildObat(d, c),
  KLINIS: (d, c) => buildKlinis(d, c),
  TINDAK_LANJUT: (d, c) => buildTindakLanjut(d, c),
  ALERGI: (d, c) => buildAlergi(d, c),
  RESUME: (d, c) => buildResume(d, c),
  // Playbook Rawat Inap v6.0 lanjutan (N2-09) — builders/klinis-lanjut.js.
  KLINIS_LANJUT: (d, c) => buildKlinisLanjut(d, c),
  // Paket B2 — diantrekan hanya bila datanya ada (modules/satusehat-usecase), bukan di setiap pulang.
  SMPK: (d, c) => buildSmpk(d, c),
  KIA: (d, c) => buildKia(d, c),
  KIA_LANJUT: (d, c) => buildKiaLanjut(d, c),
  KELAHIRAN: (d, c) => buildKelahiran(d, c),
  GIGI: (d, c) => buildGigi(d, c),
  MCU: (d, c) => buildMcu(d, c),
  PROGRAM: (d, c) => buildProgram(d, c),
  REGISTRI: (d, c) => buildRegistri(d, c),
};
/** Urutan fase kiriman klinis (ENCOUNTER ditangani terpisah, lihat service).
 * KLINIS setelah OBAT (QuestionnaireResponse merujuk MedicationRequest yang sudah terkirim). */
export const PHASE_ORDER = ['INTI', 'LAB', 'RADIOLOGI', 'OBAT', 'KLINIS', 'KLINIS_LANJUT', 'TINDAK_LANJUT', 'ALERGI', 'RESUME'];
export const ALL_PHASES = ['ENCOUNTER', ...PHASE_ORDER, ...FASE_USECASE];
