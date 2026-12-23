/**
 * SATUSEHAT KEFARMASIAN — Playbook "Pelayanan Kefarmasian" v1.3 (28-11-2024, SANDBOX), fungsi MURNI.
 * Sumber: https://satusehat.kemkes.go.id/platform/docs/id/interoperability/kefarmasian/ (Tabel 2 & 11,
 * Gambar 3 alur RS: Encounter → Observation BB/TB → MedicationRequest → POST DocumentReference →
 * "Cari Nomor Resep Nasional (NRN): GET DocumentReference by ID") + Playbook TTE v1.1 dokumen no. 20
 * (DocumentReference.type LOINC 57833-6 "Prescription for medication", context.related → MedicationRequest).
 * Diuji di tests/satusehat-b3.test.js.
 *
 * Kode persis playbook:
 *   identifier jenis pembiayaan  http://terminology.kemkes.go.id/CodeSystem/coverage-type
 *                                BPJS-K | Biaya-Sendiri | Biaya-Perusahaan | Asuransi-Swasta
 *   content.format               http://terminology.kemkes.go.id/CodeSystem/documentformat
 *                                DF000001 Homepage RS/Klinik/DPM/Puskesmas · DF000002 Link Kontak Emergensi ·
 *                                DF000003 Link Kontak Konfirmasi Resep (attachment.title + attachment.url)
 *   custodian                    Organization (kop surat: nama, alamat, telepon RS)
 *
 * ASUMSI (dicatat di laporan):
 *   - System identifier No. SEP pada DocumentReference tidak disebut di Tabel 11 → memakai system yang
 *     playbook tetapkan untuk MedicationDispense: http://sys-ids.kemkes.go.id/claim-number/{org}.
 *   - Format Nomor Resep Nasional tidak dipublikasikan → NRN = identifier balikan GET DocumentReference/{id}
 *     yang BUKAN identifier kiriman SIMRS (prescription/{org}, coverage-type, claim-number/{org}).
 *   - Penjamin PEMERINTAH (Jamkesda dsb.) tidak punya padanan coverage-type → tidak dikirim (peringatan).
 *   - identifier lokal nomor resep (http://sys-ids.kemkes.go.id/prescription/{org}, sama dengan MedicationRequest)
 *     disertakan agar DocumentReference dapat ditelusuri ke resep SIMRS.
 */
import { CS, SYS, fhirDateTime } from '../fhir.util.js';
import { clean, ref } from './fhir-dasar.js';

export const COVERAGE_TYPE = 'http://terminology.kemkes.go.id/CodeSystem/coverage-type';
export const DOC_FORMAT = 'http://terminology.kemkes.go.id/CodeSystem/documentformat';
export const claimNumber = (org) => `http://sys-ids.kemkes.go.id/claim-number/${org}`;
export const TIPE_RESEP = { system: CS.loinc, code: '57833-6', display: 'Prescription for medication' };

/** Jenis penjamin SIMRS → coverage-type Kemkes. */
export const JENIS_PEMBIAYAAN = {
  BPJS: 'BPJS-K',
  UMUM: 'Biaya-Sendiri',
  PERUSAHAAN: 'Biaya-Perusahaan',
  ASURANSI: 'Asuransi-Swasta',
};

/** Tautan kop resep (Tabel 11 butir 3b–3d). */
export const TAUTAN = [
  { key: 'homepage', code: 'DF000001', display: 'Homepage RS/Klinik/DPM/Puskesmas', judul: 'Homepage' },
  { key: 'emergensi', code: 'DF000002', display: 'Link Kontak Emergensi', judul: 'Kontak emergensi' },
  { key: 'konfirmasi', code: 'DF000003', display: 'Link Kontak Konfirmasi Resep', judul: 'Konfirmasi resep' },
];

const URL_RE = /^https?:\/\/[^\s]{3,500}$/i;

/** Observation pendukung peresepan (Bab 3): BB 29463-7 & TB 8302-2 — kunci satusehat_resource fase INTI. */
export const OBS_PENDUKUNG = [
  { kunci: 'tanda_vital:29463-7', label: 'berat badan (LOINC 29463-7)' },
  { kunci: 'tanda_vital:8302-2', label: 'tinggi badan (LOINC 8302-2)' },
];

/**
 * Prasyarat dokumen resep: Encounter & MedicationRequest sudah terkirim, BB & TB sudah terkirim,
 * IHS pasien & dokter, minimal satu tautan kop resep.
 * @returns {{ missing: string[], warnings: string[] }}
 */
export function prasyaratResep({ orgId, pasien, dokter, encounterId, mrIds, obsTerkirim, tautan, jenisPenjamin, noSep }) {
  const missing = [];
  const warnings = [];
  if (!orgId) missing.push('Organization ID SATUSEHAT belum diisi');
  if (!pasien?.ihs) missing.push('Pasien belum memiliki IHS Number');
  if (!encounterId) missing.push('Encounter kunjungan belum terkirim ke SATUSEHAT');
  if (!mrIds?.length) missing.push('MedicationRequest resep belum terkirim (fase OBAT) — obat tanpa kode KFA tidak dikirim');
  for (const o of OBS_PENDUKUNG) if (!obsTerkirim?.has(o.kunci)) missing.push(`Observation ${o.label} belum terkirim — isi tanda vital BB & TB lalu kirim fase INTI`);
  if (!dokter?.ihs) missing.push('Dokter penulis resep belum memiliki IHS Number');
  const adaTautan = TAUTAN.filter((t) => URL_RE.test(String(tautan?.[t.key] ?? '')));
  if (!adaTautan.length) missing.push('Tautan kop resep (homepage / kontak emergensi / konfirmasi resep) belum diisi di Konsol → Integrasi → SATUSEHAT Lanjutan');
  else if (adaTautan.length < TAUTAN.length) warnings.push(`Tautan kop resep belum lengkap: ${TAUTAN.filter((t) => !adaTautan.includes(t)).map((t) => t.judul).join(', ')}`);
  if (!JENIS_PEMBIAYAAN[jenisPenjamin]) warnings.push('Jenis penjamin tidak punya padanan coverage-type Kemkes — identifier jenis pembiayaan tidak dikirim');
  if (jenisPenjamin === 'BPJS' && !noSep) warnings.push('Pasien BPJS-K belum memiliki No. SEP — identifier SEP tidak dikirim');
  return { missing, warnings };
}

/** DocumentReference dokumen resep (Tabel 11). */
export function buildDocumentReferenceResep({ orgId, resep, pasien, dokter, encounterId, mrIds, jenisPenjamin, noSep, tautan, rsNama }) {
  const identifier = [{ system: SYS.prescription(orgId), use: 'official', value: resep.no_resep }];
  const pembiayaan = JENIS_PEMBIAYAAN[jenisPenjamin];
  if (pembiayaan) identifier.push({ system: COVERAGE_TYPE, value: pembiayaan });
  if (pembiayaan === 'BPJS-K' && noSep) identifier.push({ system: claimNumber(orgId), value: noSep });
  const content = TAUTAN.filter((t) => URL_RE.test(String(tautan?.[t.key] ?? ''))).map((t) => ({
    attachment: { title: `${t.judul}${rsNama ? ` ${rsNama}` : ''}`.slice(0, 200), url: String(tautan[t.key]) },
    format: { system: DOC_FORMAT, code: t.code, display: t.display },
  }));
  return clean({
    resourceType: 'DocumentReference',
    identifier,
    status: 'current',
    docStatus: 'final',
    type: { coding: [TIPE_RESEP] },
    subject: ref('Patient', pasien.ihs, pasien.nama),
    date: fhirDateTime(resep.waktu_resep),
    author: dokter?.ihs ? [ref('Practitioner', dokter.ihs, dokter.nama)] : undefined,
    custodian: ref('Organization', orgId, rsNama || undefined),
    description: `Resep ${resep.no_resep}`,
    content,
    context: {
      encounter: [ref('Encounter', encounterId)],
      related: mrIds.map((id) => ({ reference: `MedicationRequest/${id}` })),
    },
  });
}

/**
 * Nomor Resep Nasional dari balikan GET DocumentReference/{id}: identifier yang tidak dikirim SIMRS.
 * @returns {{ system: string|null, value: string }|null}
 */
export function bacaNomorResepNasional(doc, orgId) {
  const milikSimrs = new Set([SYS.prescription(orgId), COVERAGE_TYPE, claimNumber(orgId)]);
  const kandidat = (doc?.identifier ?? []).filter((i) => i?.value && !milikSimrs.has(i.system));
  if (!kandidat.length) return null;
  const utama = kandidat.find((i) => /resep|prescription|nrn/i.test(String(i.system ?? ''))) ?? kandidat[0];
  return { system: utama.system ?? null, value: String(utama.value).slice(0, 80) };
}
