/**
 * SATUSEHAT TANDA TANGAN ELEKTRONIK — Playbook "Tanda Tangan Elektronik (TTE)" v1.1 (19-10-2026, SANDBOX),
 * fungsi MURNI. Sumber: https://satusehat.kemkes.go.id/platform/docs/id/interoperability/tanda-tangan-elektronik/
 * (Tabel 2 variabel, Tabel 3 terminologi dokumen, Tabel 4 Task/Location/Device, Gambar 4 alur
 * SIMRS – SATUSEHAT FHIR – SSM). Diuji di tests/satusehat-b3.test.js.
 *
 *   Provenance.agent.type  http://terminology.hl7.org/CodeSystem/provenance-participant-type
 *                          author | attester | performer | verifier
 *   Provenance.signature.type  urn:iso-astm:E1762-95:2013
 *                          1.2.840.10065.1.12.1.1 Author's Signature · .2 Coauthor's Signature ·
 *                          .5 Verification Signature · .7 Consent Signature · .11 Consent Witness Signature
 *     (tipe tanda tangan diisi SSM saat PATCH Provenance; SIMRS mengirim agen + tipe agen).
 *   Task.code              http://terminology.kemkes.go.id electronic-sign-doc "Penandatanganan dokumen
 *                          elektronik" (bulk tanpa encounter: electronic-sign-doc-out)
 *   Task.extension.documentName.valueString (wajib), Task.input document-provenance "Dokumen Provenance"
 *   Task.output.type       kemkes signed "Signed successfully" · rejected "Rejected by signer" ·
 *                          http://hl7.org/fhir/issue-type exception "Exception"
 *
 * Jenis dokumen (Tabel 3, 23 dokumen fasyankes; no. 24–26 = dokumen ASURANSI yang ditandatangani pihak
 * asuransi, tidak dikirim SIMRS; no. 13 Perhitungan Cairan memerlukan Observation keseimbangan cairan
 * 104103-7 yang belum dicatat terstruktur di SIMRS → belum didukung).
 *
 * ASUMSI (dicatat di laporan):
 *   - URL extension documentName = https://fhir.kemkes.go.id/r4/StructureDefinition/documentName (pola URL
 *     extension SATUSEHAT, mis. unitPrice/totalPrice/primaryCareProvider di profil id-fhir).
 *   - Task.intent "order" (playbook tidak menyebut nilai; elemen wajib R4); requester = Organization RS,
 *     owner = penanda tangan nakes pertama; QR berisi "Task/{id}" (Gambar 4 langkah 9).
 *   - Consent menaut Composition dokumen lewat Consent.provision.data (meaning "related") karena
 *     Consent.sourceReference R4 tidak menerima Composition; Consent.policy.uri =
 *     http://satusehat.kemkes.go.id/fhir/consent-policy (halaman resource Consent SATUSEHAT).
 *   - Consent.identifier (wajib) memakai pola sys-ids SATUSEHAT: http://sys-ids.kemkes.go.id/consent/{org}
 *     (system resmi tidak dipublikasikan); Composition memakai composition/{org} (sama dengan fase RESUME).
 *   - Penanda tangan berupa wali/saksi/keluarga (RelatedPerson) belum dapat dikirim karena SIMRS belum
 *     mendaftarkan RelatedPerson ke SATUSEHAT → dilewati dengan peringatan; minimal satu agen wajib ada.
 */
import { CS, SYS, fhirDateTime, xhtml } from '../fhir.util.js';
import { clean, ref } from './fhir-dasar.js';

export const PPT = 'http://terminology.hl7.org/CodeSystem/provenance-participant-type';
export const SIG = 'urn:iso-astm:E1762-95:2013';
export const EXT_DOCUMENT_NAME = 'https://fhir.kemkes.go.id/r4/StructureDefinition/documentName';
export const CONSENT_POLICY = 'http://satusehat.kemkes.go.id/fhir/consent-policy';
const CONSENT_SCOPE = 'http://terminology.hl7.org/CodeSystem/consentscope';
const CONSENT_CAT = 'http://terminology.hl7.org/CodeSystem/consentcategorycodes';

export const TANDA_TANGAN = {
  '1.2.840.10065.1.12.1.1': "Author's Signature",
  '1.2.840.10065.1.12.1.2': "Coauthor's Signature",
  '1.2.840.10065.1.12.1.5': 'Verification Signature',
  '1.2.840.10065.1.12.1.7': 'Consent Signature',
  '1.2.840.10065.1.12.1.11': 'Consent Witness Signature',
};
const AGEN = { author: 'Author', attester: 'Attester', performer: 'Performer', verifier: 'Verifier' };

const k = (system, code, display) => ({ system, code, display });
const kemkes = (code, display) => k(CS.kemkes, code, display);
const loinc = (code, display) => k(CS.loinc, code, display);
// Penanda tangan: siapa = NAKES (Practitioner ber-IHS) | PASIEN (Patient) | WALI | SAKSI (RelatedPerson, belum didukung)
const ttd = (label, siapa, agen, sig) => ({ label, siapa, agen, sig: `1.2.840.10065.1.12.1.${sig}` });
const PETUGAS_INFO = ttd('Petugas pemberi informasi', 'NAKES', 'attester', 2);
const PASIEN_WALI = ttd('Pasien / wali', 'PASIEN', 'author', 7);
const SAKSI = ttd('Saksi', 'SAKSI', 'attester', 11);
const TREATMENT = k(CONSENT_SCOPE, 'treatment', 'Treatment');
const ADR = k(CONSENT_SCOPE, 'adr', 'Advanced Care Directive');
const PROC_CONSENT = loinc('64293-4', 'Procedure consent Document');

// Seksi Composition berkode (Tabel 3) — entry diisi dari resource yang SUDAH terkirim (sumber).
const S_VITAL = { code: '8716-3', display: 'Vital signs', sumber: 'TTV' };
const S_KELUHAN = { code: '10154-3', display: 'Chief complaint', sumber: 'KELUHAN' };
const S_FISIK = { code: '29545-1', display: 'Physical findings Narrative', sumber: null };
const S_PENUNJANG = { code: '30954-2', display: 'Relevant diagnostic tests/laboratory data Narrative', sumber: 'PENUNJANG' };
const S_ALERGI = { code: '48765-2', display: 'Allergies and adverse reactions Document', sumber: 'ALERGI' };
const S_RENCANA = { code: '18776-5', display: 'Plan of care note', sumber: null };

/**
 * Jenis dokumen playbook. kelompok:
 *   CONSENT     → POST Composition (type + section.text) + Consent (scope/category) → target keduanya
 *   COMPOSITION → POST Composition (type + seksi) → target Composition
 *   TARGET      → resource yang SUDAH terkirim fase lain (DiagnosticReport / DocumentReference / ServiceRequest / Composition)
 */
export const JENIS_TTE = {
  GENERAL_CONSENT: { no: 1, nama: 'General Consent', kelompok: 'CONSENT', type: kemkes('general-consent-doc', 'General Consent Document'), scope: kemkes('general-consent', 'General Consent'), category: loinc('59284-0', 'Patient Consent'), ttd: [PETUGAS_INFO, PASIEN_WALI] },
  IC_TINDAKAN: { no: 2, nama: 'Informed Consent Tindakan', kelompok: 'CONSENT', type: PROC_CONSENT, scope: TREATMENT, category: PROC_CONSENT, ttd: [PETUGAS_INFO, PASIEN_WALI, SAKSI] },
  IC_ANESTESI: { no: 3, nama: 'Informed Consent Anestesi', kelompok: 'CONSENT', type: loinc('61359-6', 'Anesthesia consent Document'), scope: TREATMENT, category: PROC_CONSENT, ttd: [ttd('DPJP anestesi', 'NAKES', 'author', 1), PETUGAS_INFO, PASIEN_WALI, SAKSI] },
  IC_ABORSI: { no: 4, nama: 'Informed Consent Aborsi', kelompok: 'CONSENT', type: loinc('52027-0', 'Abortion consent Document'), scope: TREATMENT, category: loinc('52027-0', 'Abortion consent Document'), ttd: [PETUGAS_INFO, PASIEN_WALI, SAKSI] },
  DNR: { no: 5, nama: 'Pernyataan DNR', kelompok: 'CONSENT', type: kemkes('dnr-doc', 'Do Not Resuscitate Document'), scope: ADR, category: k(CONSENT_CAT, 'dnr', 'Do Not Resuscitate'), ttd: [ttd('Pasien', 'PASIEN', 'author', 7), SAKSI] },
  APS: { no: 6, nama: 'Lembar Pulang Atas Permintaan Sendiri', kelompok: 'CONSENT', type: kemkes('dama-doc', 'Discharge Against Medical Advice Document'), scope: TREATMENT, category: kemkes('dama', 'Discharge Against Medical Advice'), ttd: [PASIEN_WALI, SAKSI] },
  HENTI_TERAPI: { no: 7, nama: 'Penghentian/Penundaan Terapi Bantuan Hidup', kelompok: 'CONSENT', type: kemkes('term-susp-lst-doc', 'Termination or Suspension of Life Support Therapy Document'), scope: ADR, category: k(CONSENT_CAT, 'hcd', 'Health Care Directive'), ttd: [PASIEN_WALI, SAKSI] },
  JENAZAH: { no: 8, nama: 'Formulir Layanan Jenazah', kelompok: 'CONSENT', type: kemkes('mortuary-service-doc', 'Mortuary Service Document'), scope: TREATMENT, category: PROC_CONSENT, ttd: [PETUGAS_INFO, ttd('Wali', 'WALI', 'author', 7), SAKSI] },
  LIMBAH_PATOLOGIS: { no: 9, nama: 'Serah Terima Limbah Patologis', kelompok: 'CONSENT', type: kemkes('pwh-doc', 'Pathological Waste Handover Document'), scope: TREATMENT, category: PROC_CONSENT, ttd: [ttd('Petugas yang menyerahkan', 'NAKES', 'author', 1), ttd('Keluarga pasien', 'WALI', 'author', 7), ttd('Pengelola limbah', 'NAKES', 'performer', 2), SAKSI] },
  AKHIR_HAYAT: { no: 10, nama: 'Pengkajian Pasien Menjelang Akhir Hayat', kelompok: 'COMPOSITION', type: loinc('85435-6', 'Palliative care Note'), seksi: [S_VITAL, S_KELUHAN], ttd: [ttd('Dokter / perawat', 'NAKES', 'author', 1), ttd('Keluarga pasien', 'WALI', 'attester', 7)] },
  KAMAR_PEMULIHAN: { no: 11, nama: 'Catatan Kamar Pemulihan', kelompok: 'COMPOSITION', type: loinc('67860-7', 'Postoperative evaluation and management note'), seksi: [S_VITAL, S_RENCANA], ttd: [ttd('Perawat RR/PACU', 'NAKES', 'author', 2), ttd('Penerima pasien', 'NAKES', 'attester', 11), ttd('Dokter anestesi', 'NAKES', 'author', 1)] },
  SEDASI_ANESTESI: { no: 12, nama: 'Catatan Sedasi dan Anestesi', kelompok: 'COMPOSITION', type: loinc('84061-1', 'Anesthesiology Postoperative evaluation and management note'), seksi: [S_VITAL, S_FISIK, S_KELUHAN, S_PENUNJANG, S_ALERGI], ttd: [ttd('Perawat anestesi', 'NAKES', 'author', 2), ttd('Perawat RR/PACU', 'NAKES', 'attester', 11), ttd('Dokter anestesi', 'NAKES', 'author', 1)] },
  GRAFIK_INTENSIF: { no: 14, nama: 'Proof Grafik Intensif', kelompok: 'COMPOSITION', type: loinc('77440-6', 'Critical care medicine Flowsheet'), seksi: [S_VITAL, S_FISIK, S_KELUHAN, S_PENUNJANG, S_ALERGI, { code: 'TK000004', display: 'Diagnosis', system: CS.kemkes, sumber: 'DIAGNOSIS' }], ttd: [ttd('Perawat', 'NAKES', 'author', 1), ttd('DPJP', 'NAKES', 'verifier', 5)] },
  NAIK_KELAS: { no: 15, nama: 'Pernyataan Naik Kelas', kelompok: 'CONSENT', type: kemkes('upgrade-class-doc', 'Upgrade Class Document'), scope: TREATMENT, category: kemkes('upgrade-class', 'Upgrade Class'), ttd: [ttd('Pasien / wali', 'PASIEN', 'author', 1), ttd('Petugas yang memverifikasi', 'NAKES', 'verifier', 5)] },
  KESANGGUPAN_BIAYA: { no: 16, nama: 'Pernyataan Kesanggupan Biaya', kelompok: 'CONSENT', type: kemkes('finance-doc', 'Financial Responsibility Document'), scope: TREATMENT, category: kemkes('finance', 'Financial Responsibility Agreement'), ttd: [ttd('Pasien / wali', 'PASIEN', 'author', 1), ttd('Petugas yang memverifikasi', 'NAKES', 'verifier', 5)] },
  // Playbook menulis system terminology.kemkes.go.id untuk kode 34895-3 (diikuti apa adanya).
  EDUKASI: { no: 17, nama: 'Lembar Edukasi', kelompok: 'COMPOSITION', type: kemkes('34895-3', 'Education note'), seksi: [], ttd: [ttd('Pemberi edukasi', 'NAKES', 'author', 1), ttd('Penerima edukasi (pasien)', 'PASIEN', 'attester', 7)] },
  LAB: { no: 18, nama: 'Laporan Hasil Laboratorium', kelompok: 'TARGET', target: 'DiagnosticReport', ttd: [ttd('Petugas laboratorium', 'NAKES', 'author', 1), ttd('Dokter laboratorium', 'NAKES', 'verifier', 5)] },
  RAD: { no: 19, nama: 'Laporan Hasil Radiologi', kelompok: 'TARGET', target: 'DiagnosticReport', ttd: [ttd('Dokter radiologi', 'NAKES', 'author', 1)] },
  RESEP: { no: 20, nama: 'Resep', kelompok: 'TARGET', target: 'DocumentReference', ttd: [ttd('Dokter penulis resep', 'NAKES', 'author', 1)] },
  SPRI: { no: 21, nama: 'Surat Perintah Rawat Inap', kelompok: 'TARGET', target: 'ServiceRequest', ttd: [ttd('DPJP', 'NAKES', 'author', 1)] },
  RESUME: { no: 22, nama: 'Resume Medis', kelompok: 'TARGET', target: 'Composition', ttd: [ttd('DPJP', 'NAKES', 'author', 1)] },
  PELEPASAN_INFORMASI: { no: 23, nama: 'Surat Kuasa Pelepasan Informasi dan Data Medik', kelompok: 'CONSENT', type: kemkes('surat-pelepasan-informasi-medik', 'Surat Kuasa Pelepasan Informasi dan Data Medik'), scope: k(CONSENT_SCOPE, 'patient-privacy', 'Privacy Consent'), category: k(CONSENT_CAT, 'npp', 'Notice of Privacy Practices'), ttd: [ttd('Pemberi kuasa (pasien)', 'PASIEN', 'author', 7)] },
};

/**
 * Pemetaan jenis dokumen v2 → jenis playbook (bawaan; petugas dapat memilih jenis lain yang sesuai).
 *   tte_dokumen.jenis: RESUME_MEDIS/RINGKASAN_PULANG → RESUME; HASIL_PENUNJANG → LAB (atau RAD);
 *   CONSENT → IC_TINDAKAN; SURAT/LAINNYA → harus dipilih petugas.
 *   consent.jenis: GENERAL → GENERAL_CONSENT; INFORMED/PENOLAKAN/TRANSFUSI → IC_TINDAKAN; ANESTESI → IC_ANESTESI.
 */
export function jenisBawaan(sumber, jenis) {
  if (sumber === 'CONSENT') return { GENERAL: 'GENERAL_CONSENT', ANESTESI: 'IC_ANESTESI', INFORMED: 'IC_TINDAKAN', PENOLAKAN: 'IC_TINDAKAN', TRANSFUSI: 'IC_TINDAKAN' }[jenis] ?? null;
  return { RESUME_MEDIS: 'RESUME', RINGKASAN_PULANG: 'RESUME', HASIL_PENUNJANG: 'LAB', CONSENT: 'IC_TINDAKAN' }[jenis] ?? null;
}
/** Jenis playbook yang boleh dipilih untuk sumber/jenis v2 tertentu (mencegah salah petakan). */
export function jenisBoleh(sumber, jenis) {
  const consent = Object.keys(JENIS_TTE).filter((x) => JENIS_TTE[x].kelompok === 'CONSENT');
  if (sumber === 'CONSENT') return consent;
  switch (jenis) {
    case 'RESUME_MEDIS':
    case 'RINGKASAN_PULANG':
      return ['RESUME'];
    case 'HASIL_PENUNJANG':
      return ['LAB', 'RAD'];
    case 'CONSENT':
      return consent;
    default:
      return Object.keys(JENIS_TTE);
  }
}

/**
 * Agen Provenance dari daftar penanda tangan yang tersedia.
 * @param {string} jenis
 * @param {{ nakes: Array<{ihs?:string, nama?:string}>, pasien: {ihs?:string, nama?:string}|null, pasienMenandatangani: boolean }} p
 * @returns {{ agent: object[], penanda: object[], warnings: string[] }}
 */
export function agenProvenance(jenis, { nakes = [], pasien = null, pasienMenandatangani = true }) {
  const j = JENIS_TTE[jenis];
  const agent = [];
  const penanda = [];
  const warnings = [];
  // Slot NAKES diisi berurutan oleh nakes yang berbeda (penanda tangan dokumen mengisi slot pertama);
  // slot yang tidak punya orang tidak diisi orang yang sama (agar peran tidak tercatat keliru).
  const antrianNakes = nakes.filter((n) => n?.ihs);
  let iNakes = 0;
  for (const t of j.ttd) {
    let who = null;
    if (t.siapa === 'NAKES') {
      const n = antrianNakes[iNakes];
      if (n) {
        who = ref('Practitioner', n.ihs, n.nama ?? undefined);
        iNakes++;
      }
    } else if (t.siapa === 'PASIEN' && pasienMenandatangani && pasien?.ihs) who = ref('Patient', pasien.ihs, pasien.nama ?? undefined);
    if (!who) {
      const sebab =
        t.siapa === 'NAKES'
          ? 'tenaga kesehatan ber-IHS untuk peran ini belum tercatat'
          : t.siapa === 'PASIEN' && pasienMenandatangani
            ? 'pasien belum memiliki IHS'
            : 'penanda tangan bukan pasien/nakes (RelatedPerson belum didukung SIMRS)';
      warnings.push(`${t.label}: ${sebab} — tidak disertakan`);
      continue;
    }
    // Satu orang tidak dicantumkan dua kali dengan tipe agen yang sama.
    if (agent.some((a) => a.who.reference === who.reference && a.type.coding[0].code === t.agen)) continue;
    agent.push({ type: { coding: [{ system: PPT, code: t.agen, display: AGEN[t.agen] }] }, who });
    penanda.push({ peran: t.label, agen: t.agen, tanda_tangan: t.sig, tanda_tangan_display: TANDA_TANGAN[t.sig], reference: who.reference, nama: who.display ?? null });
  }
  return { agent, penanda, warnings };
}

/** Composition dokumen (kelompok CONSENT / COMPOSITION). */
export function buildCompositionTte({ orgId, jenis, pasien, encounterId, penulis, judul, teks, waktu, seksiEntry = {}, identifierValue }) {
  const j = JENIS_TTE[jenis];
  const narasi = (s) => ({ status: 'generated', div: `<div xmlns="http://www.w3.org/1999/xhtml">${xhtml(s)}</div>` });
  const section = [];
  if (j.kelompok === 'CONSENT' || !j.seksi?.length) section.push({ title: judul, text: narasi(teks || judul) });
  for (const s of j.seksi ?? []) {
    const entry = s.sumber ? seksiEntry[s.sumber] ?? [] : [];
    section.push(clean({
      title: s.display,
      code: { coding: [{ system: s.system ?? CS.loinc, code: s.code, display: s.display }] },
      text: narasi(entry.length ? `${s.display}: ${entry.length} data terlampir` : `${s.display}: lihat dokumen ${judul}`),
      entry: entry.length ? entry : undefined,
    }));
  }
  return clean({
    resourceType: 'Composition',
    identifier: identifierValue ? { system: SYS.composition(orgId), value: identifierValue } : undefined,
    status: 'final',
    type: { coding: [j.type] },
    subject: ref('Patient', pasien.ihs, pasien.nama),
    encounter: encounterId ? ref('Encounter', encounterId) : undefined,
    date: fhirDateTime(waktu),
    author: [penulis?.ihs ? ref('Practitioner', penulis.ihs, penulis.nama) : ref('Organization', orgId)],
    title: judul,
    custodian: ref('Organization', orgId),
    section,
  });
}

/** Consent (kelompok CONSENT) — keputusan SETUJU → permit, MENOLAK → deny. */
export function buildConsentTte({ orgId, jenis, pasien, compositionRef, waktu, keputusan = 'SETUJU', identifierValue }) {
  const j = JENIS_TTE[jenis];
  return clean({
    resourceType: 'Consent',
    identifier: [{ system: `http://sys-ids.kemkes.go.id/consent/${orgId}`, value: identifierValue }],
    status: 'active',
    scope: { coding: [j.scope] },
    category: [{ coding: [j.category] }],
    patient: ref('Patient', pasien.ihs, pasien.nama),
    dateTime: fhirDateTime(waktu),
    organization: [ref('Organization', orgId)],
    policy: [{ uri: CONSENT_POLICY }],
    verification: [{ verified: true, verificationDate: fhirDateTime(waktu) }],
    provision: {
      type: keputusan === 'MENOLAK' ? 'deny' : 'permit',
      data: compositionRef ? [{ meaning: 'related', reference: compositionRef }] : undefined,
    },
  });
}

/** Provenance (tanpa signature — tanda tangan ditambahkan SSM melalui PATCH). */
export function buildProvenanceTte({ targets, agent, waktu }) {
  return clean({ resourceType: 'Provenance', target: targets, recorded: fhirDateTime(waktu ?? new Date()), agent });
}

/** Task penandatanganan (Tabel 4). */
export function buildTaskTte({ orgId, provenanceId, pasien, encounterId, namaDokumen, owner, waktu }) {
  const t = fhirDateTime(waktu ?? new Date());
  return clean({
    resourceType: 'Task',
    extension: [{ url: EXT_DOCUMENT_NAME, valueString: String(namaDokumen).slice(0, 250) }],
    status: 'requested',
    intent: 'order',
    priority: 'routine',
    code: { coding: [encounterId ? kemkes('electronic-sign-doc', 'Penandatanganan dokumen elektronik') : kemkes('electronic-sign-doc-out', 'Penandatanganan dokumen elektronik bulk')] },
    for: pasien?.ihs ? ref('Patient', pasien.ihs, pasien.nama) : undefined,
    encounter: encounterId ? ref('Encounter', encounterId) : undefined,
    authoredOn: t,
    lastModified: t,
    requester: ref('Organization', orgId),
    owner: owner ?? undefined,
    input: [{ type: { coding: [kemkes('document-provenance', 'Dokumen Provenance')] }, valueReference: { reference: `Provenance/${provenanceId}` } }],
  });
}

/** Hasil penandatanganan dari Task (Tabel 4 butir 4). */
export function bacaHasilTte(task) {
  for (const o of task?.output ?? []) {
    const codes = (o?.type?.coding ?? []).map((c) => c.code);
    if (codes.includes('signed')) return { status: 'DITANDATANGANI', kode: 'signed', provenance: o.valueReference?.reference ?? null };
    if (codes.includes('rejected')) return { status: 'DITOLAK', kode: 'rejected', provenance: o.valueReference?.reference ?? null };
    if (codes.includes('exception')) return { status: 'GAGAL_TTD', kode: 'exception', provenance: o.valueReference?.reference ?? null };
  }
  if (['rejected', 'cancelled'].includes(task?.status)) return { status: 'DITOLAK', kode: task.status, provenance: null };
  if (task?.status === 'failed') return { status: 'GAGAL_TTD', kode: 'failed', provenance: null };
  return { status: 'MENUNGGU_TTD', kode: null, provenance: null };
}
