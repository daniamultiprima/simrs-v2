/**
 * Utilitas FHIR untuk SATUSEHAT.
 *
 * FORMAT WAKTU — dokumentasi resmi (halaman Patient/Encounter/Condition & seluruh
 * playbook, https://satusehat.kemkes.go.id/platform/docs/id/fhir/resources/encounter/):
 *   "Standar format waktu yang digunakan dalam pengiriman data adalah UTC +00",
 *   mis. 17.35 WIB 23-08-2023 → "2023-08-23T10:35:00+00:00".
 * Database menyimpan waktu lokal RS ("YYYY-MM-DD HH:mm:ss", zona DB_TIMEZONE),
 * jadi di sini dikonversi ke UTC dengan offset "+00:00".
 */
import crypto from 'node:crypto';
import { env } from '../../config/env.js';
import { formatDate } from '../../utils/date.js';

const p2 = (n) => String(n).padStart(2, '0');
const utcString = (d) =>
  `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}T${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}+00:00`;

/**
 * Waktu lokal RS → ISO 8601 UTC "+00:00" (null jika kosong/tidak valid).
 *   fhirDateTime('2026-11-04 08:00:05', '+07:00') → '2026-11-04T01:00:05+00:00'
 * @param {string|Date|null|undefined} value
 * @param {string} [tz] offset zona waktu data lokal (default DB_TIMEZONE)
 */
export function fhirDateTime(value, tz = env.DB_TIMEZONE) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : utcString(value);
  const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return null;
  const off = String(tz ?? '+00:00').match(/^([+-])(\d{2}):(\d{2})$/);
  const offMin = off ? (off[1] === '-' ? -1 : 1) * (Number(off[2]) * 60 + Number(off[3])) : 0;
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)) - offMin * 60_000;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : utcString(d);
}

/** Tanggal saja (birthDate) "YYYY-MM-DD". */
export function fhirDate(value) {
  if (!value) return null;
  // Date → tanggal KALENDER lokal (zona RS); toISOString() (UTC) menggeser 00:00–07:00 WIB ke kemarin.
  const m = String(value instanceof Date ? formatDate(value) : value).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

/** Selisih menit antara dua waktu lokal (untuk Encounter.length). */
export function selisihMenit(a, b) {
  const x = Date.parse(fhirDateTime(a) ?? '');
  const y = Date.parse(fhirDateTime(b) ?? '');
  return Number.isFinite(x) && Number.isFinite(y) && y >= x ? Math.round((y - x) / 60_000) : null;
}

/** Regex validasi format waktu yang diterima SATUSEHAT (dipakai di test). */
export const FHIR_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/;
/** Format UTC yang dikirim modul ini. */
export const FHIR_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+00:00$/;

/** UUID v4 untuk fullUrl "urn:uuid:..." di dalam bundle. */
export const uuid = () => crypto.randomUUID();

/** Escape teks untuk narrative XHTML (Composition.section.text.div). */
export function xhtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/** Sistem identifier per resource (wajib memakai Organization ID RS). */
export const SYS = {
  organization: (org) => `http://sys-ids.kemkes.go.id/organization/${org}`,
  encounter: (org) => `http://sys-ids.kemkes.go.id/encounter/${org}`,
  location: (org) => `http://sys-ids.kemkes.go.id/location/${org}`,
  servicerequest: (org) => `http://sys-ids.kemkes.go.id/servicerequest/${org}`,
  acsn: (org) => `http://sys-ids.kemkes.go.id/acsn/${org}`,
  specimen: (org) => `http://sys-ids.kemkes.go.id/specimen/${org}`,
  observation: (org) => `http://sys-ids.kemkes.go.id/observation/${org}`,
  diagnostic: (org, jenis) => `http://sys-ids.kemkes.go.id/diagnostic/${org}/${jenis}`,
  medication: (org) => `http://sys-ids.kemkes.go.id/medication/${org}`,
  prescription: (org) => `http://sys-ids.kemkes.go.id/prescription/${org}`,
  prescriptionItem: (org) => `http://sys-ids.kemkes.go.id/prescription-item/${org}`,
  allergy: (org) => `http://sys-ids.kemkes.go.id/allergy/${org}`,
  composition: (org) => `http://sys-ids.kemkes.go.id/composition/${org}`,
  clinicalImpression: (org) => `http://sys-ids.kemkes.go.id/clinicalimpression/${org}`,
  nutritionOrder: (org) => `http://sys-ids.kemkes.go.id/nutritionorder/${org}`,
};

/** Sistem kode terminologi. */
export const CS = {
  nik: 'https://fhir.kemkes.go.id/id/nik',
  nikIbu: 'https://fhir.kemkes.go.id/id/nik-ibu',
  kk: 'https://fhir.kemkes.go.id/id/kk',
  ihsNumber: 'https://fhir.kemkes.go.id/id/ihs-number',
  actCode: 'http://terminology.hl7.org/CodeSystem/v3-ActCode',
  participationType: 'http://terminology.hl7.org/CodeSystem/v3-ParticipationType',
  diagnosisRole: 'http://terminology.hl7.org/CodeSystem/diagnosis-role',
  dischargeDisposition: 'http://terminology.hl7.org/CodeSystem/discharge-disposition',
  conditionClinical: 'http://terminology.hl7.org/CodeSystem/condition-clinical',
  conditionCategory: 'http://terminology.hl7.org/CodeSystem/condition-category',
  icd10: 'http://hl7.org/fhir/sid/icd-10',
  icd9cm: 'http://hl7.org/fhir/sid/icd-9-cm',
  loinc: 'http://loinc.org',
  snomed: 'http://snomed.info/sct',
  ucum: 'http://unitsofmeasure.org',
  kemkes: 'http://terminology.kemkes.go.id',
  obsCategory: 'http://terminology.hl7.org/CodeSystem/observation-category',
  interpretation: 'http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation',
  v2_0074: 'http://terminology.hl7.org/CodeSystem/v2-0074',
  v2_0203: 'http://terminology.hl7.org/CodeSystem/v2-0203',
  kfa: 'http://sys-ids.kemkes.go.id/kfa',
  medicationType: 'http://terminology.kemkes.go.id/CodeSystem/medication-type',
  medicationForm: 'http://terminology.kemkes.go.id/CodeSystem/medication-form',
  medReqCategory: 'http://terminology.hl7.org/CodeSystem/medicationrequest-category',
  // Perhatikan segmen "/fhir/" — konsisten di seluruh contoh resmi SATUSEHAT.
  medDispenseCategory: 'http://terminology.hl7.org/fhir/CodeSystem/medicationdispense-category',
  atcRoute: 'http://www.whocc.no/atc',
  orderableDrugForm: 'http://terminology.hl7.org/CodeSystem/v3-orderableDrugForm',
  allergyClinical: 'http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical',
  allergyVerification: 'http://terminology.hl7.org/CodeSystem/allergyintolerance-verification',
  locationPhysical: 'http://terminology.hl7.org/CodeSystem/location-physical-type',
  orgType: 'http://terminology.hl7.org/CodeSystem/organization-type',
  serviceClassInpatient: 'http://terminology.kemkes.go.id/CodeSystem/locationServiceClass-Inpatient',
  serviceClassOutpatient: 'http://terminology.kemkes.go.id/CodeSystem/locationServiceClass-Outpatient',
  upgradeClass: 'http://terminology.kemkes.go.id/CodeSystem/locationUpgradeClass',
  maritalStatus: 'http://terminology.hl7.org/CodeSystem/v3-MaritalStatus',
  kemkesClinicalTerm: 'http://terminology.kemkes.go.id/CodeSystem/clinical-term',
  kptl: 'http://terminology.kemkes.go.id/CodeSystem/kptl',
  roleCode: 'http://terminology.hl7.org/CodeSystem/v3-RoleCode',
};

/** URL StructureDefinition (extension & profile) SATUSEHAT. */
export const EXT = {
  medicationType: 'https://fhir.kemkes.go.id/r4/StructureDefinition/MedicationType',
  locationServiceClass: 'https://fhir.kemkes.go.id/r4/StructureDefinition/LocationServiceClass',
  serviceClass: 'https://fhir.kemkes.go.id/r4/StructureDefinition/ServiceClass',
  administrativeCode: 'https://fhir.kemkes.go.id/r4/StructureDefinition/administrativeCode',
  birthPlace: 'https://fhir.kemkes.go.id/r4/StructureDefinition/birthPlace',
};
export const PROFILE = {
  patient: 'https://fhir.kemkes.go.id/r4/StructureDefinition/Patient',
  medication: 'https://fhir.kemkes.go.id/r4/StructureDefinition/Medication',
};

/**
 * Kelas perawatan RS → kode locationServiceClass-Inpatient (1/2/3/vip/vvip).
 * Di atas VVIP (suite) dikirim "vvip" sesuai panduan. Kelas yang tidak dapat
 * dipetakan (mis. ICU / KRIS) → null (pemanggil memberi peringatan).
 * @param {{ kode?: string, nama?: string, kode_bpjs?: string|null }} kelas
 */
export function kelasLayanan(kelas) {
  if (!kelas) return null;
  const s = `${kelas.kode ?? ''} ${kelas.nama ?? ''}`.toUpperCase();
  if (/VVIP|SUITE|PRESIDEN|SUPER\s*VIP/.test(s)) return { code: 'vvip', display: 'Kelas VVIP' };
  if (/\bVIP\b/.test(s)) return { code: 'vip', display: 'Kelas VIP' };
  const b = String(kelas.kode_bpjs ?? '').trim();
  const n = ['1', '2', '3'].includes(b) ? b : (s.match(/KELAS\s*(III|II|I|[123])\b/)?.[1] ?? null);
  const num = { I: '1', II: '2', III: '3' }[n] ?? n;
  return num ? { code: num, display: `Kelas ${num}` } : null;
}

/** Kode wilayah Kemendagri ("32.12.12.2013") → extension administrativeCode. */
export function administrativeCode(kelurahanKode, { rt, rw } = {}) {
  const d = String(kelurahanKode ?? '').replace(/\D/g, '');
  if (d.length < 10) return null;
  const ext = [
    { url: 'province', valueCode: d.slice(0, 2) },
    { url: 'city', valueCode: d.slice(0, 4) },
    { url: 'district', valueCode: d.slice(0, 6) },
    { url: 'village', valueCode: d.slice(0, 10) },
  ];
  if (rw) ext.push({ url: 'rw', valueCode: String(rw).replace(/^0+(?=\d)/, '') });
  if (rt) ext.push({ url: 'rt', valueCode: String(rt).replace(/^0+(?=\d)/, '') });
  return { url: EXT.administrativeCode, extension: ext };
}

/** Ambil "Tipe/ID" dari entry.response (location "Encounter/abc/_history/1" atau resourceID). */
export function parseResponseRef(entry) {
  const r = entry?.response ?? {};
  if (r.resourceType && r.resourceID) return { type: r.resourceType, id: r.resourceID };
  const loc = String(r.location ?? '');
  const m = loc.match(/(?:^|\/)([A-Z][A-Za-z]+)\/([A-Za-z0-9\-.]{1,64})(?:\/_history|$)/);
  if (m) return { type: m[1], id: m[2] };
  if (entry?.resource?.resourceType && entry?.resource?.id) return { type: entry.resource.resourceType, id: entry.resource.id };
  return null;
}

/** Validasi ID resource dari server (dipakai sebelum disisipkan ke path URL). */
export const SAFE_ID_RE = /^[A-Za-z0-9\-.]{1,64}$/;
