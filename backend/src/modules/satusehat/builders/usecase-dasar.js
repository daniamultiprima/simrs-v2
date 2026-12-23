/**
 * PEMBANTU BERSAMA builder use case program SATUSEHAT (paket B2) — fungsi MURNI.
 *
 *   USECASE           daftar use case + playbook/versi/lingkungan (sumber tunggal untuk sakelar & dasbor)
 *   FASE_USECASE      fase antrean baru (satusehat_antrian.resource, migrasi 685)
 *   pengumpul(ctx, d) collector idempoten yang JUGA melihat resource terkirim lintas kunjungan
 *                     (mis. BB lahir bayi terkirim di kunjungan bayi tidak dikirim ulang di kunjungan ibu)
 *   kosong/nonaktif   hasil builder standar { bundle, meta, warnings, missing }
 *   obs()             kerangka Observation umum (status final, subject, encounter, performer, effective)
 */
import { CS } from '../fhir.util.js';
import { bundleOf, clean, collector, kunci } from './fhir-dasar.js';

/** lingkungan: PRODUKSI = halaman playbook tanpa label sandbox; SANDBOX = "hanya tersedia di Environment Sandbox". */
export const USECASE = [
  { kode: 'SMPK', fase: 'SMPK', nama: 'Sertifikat Medis Penyebab Kematian (SMPK)', playbook: 'SMPK v1.5 (9 Sep 2026)', lingkungan: 'PRODUKSI', sumber: 'Menu SMPK' },
  { kode: 'KIA', fase: 'KIA', nama: 'Intranatal Care (INC), Neonatus & Skrining Hipotiroid Kongenital', playbook: 'INC v2.7 · Neonatus v2.6 · SHK v2.1 (2024)', lingkungan: 'PRODUKSI', sumber: 'RME → KIA & KB (kelahiran, neonatal), Catatan Kebidanan' },
  // Migrasi 805/806/810 — NONAKTIF bawaan: kode kustom ANC & system EpisodeOfCare perlu diuji di sandbox.
  { kode: 'ANC_PNC', fase: 'KIA_LANJUT', nama: 'Antenatal Care (ANC) & Postnatal Care (nifas KF1–KF4)', playbook: 'ANC · PNC (dibaca 26 Nov 2026)', lingkungan: 'PRODUKSI', sumber: 'RME → KIA & KB (ANC, nifas)' },
  { kode: 'BBL', fase: 'KIA_LANJUT', nama: 'Bayi Baru Lahir — sampel SHK, vitamin K1, kunjungan neonatal KN1–KN3', playbook: 'SHK v2.1 · Neonatus v2.6 (2024)', lingkungan: 'PRODUKSI', sumber: 'RME → KIA & KB (panel Bayi Baru Lahir)' },
  { kode: 'KELAHIRAN', fase: 'KELAHIRAN', nama: 'Data Kelahiran → akta kelahiran digital (SIAK)', playbook: 'Data Kelahiran v1.0 (26 Jun 2026)', lingkungan: 'SANDBOX', sumber: 'SATUSEHAT → Data Kelahiran (Akta)' },
  { kode: 'GIGI', fase: 'GIGI', nama: 'Gigi (odontogram)', playbook: 'Rawat Jalan Gigi v1.5 (7 Agu 2024)', lingkungan: 'PRODUKSI', sumber: 'Odontogram (status FINAL)' },
  { kode: 'MCU', fase: 'MCU', nama: 'Medical Check Up', playbook: 'MCU v1.0 (6 Okt 2026)', lingkungan: 'PRODUKSI', sumber: 'MCU (kesimpulan dokter)' },
  { kode: 'TB', fase: 'PROGRAM', nama: 'Tuberkulosis (EpisodeOfCare + data SITB)', playbook: 'Tuberkulosis v4.3 (5 Nov 2024)', lingkungan: 'SANDBOX', sumber: 'Surveilans → notifikasi SITB (terverifikasi)' },
  { kode: 'HIV', fase: 'PROGRAM', nama: 'HIV (Fase 1 — terduga & kelompok populasi)', playbook: 'HIV Fase 1 v1.3 (15 Agu 2024)', lingkungan: 'SANDBOX', sumber: 'Surveilans → notifikasi SIHA (terverifikasi)' },
  { kode: 'REG_KANKER', fase: 'REGISTRI', nama: 'Registrasi Kanker', playbook: 'Registrasi Kanker v1.0 (1 Apr 2026)', lingkungan: 'SANDBOX', sumber: 'Registri KJSU (terverifikasi)' },
  { kode: 'REG_STROKE', fase: 'REGISTRI', nama: 'Simplifikasi Registrasi Stroke', playbook: 'Stroke v1.0 (5 Okt 2026)', lingkungan: 'PRODUKSI', sumber: 'Registri KJSU (terverifikasi)' },
  { kode: 'REG_JANTUNG', fase: 'REGISTRI', nama: 'Simplifikasi Registrasi Jantung', playbook: 'Jantung v1.0 (13 Agu 2026)', lingkungan: 'PRODUKSI', sumber: 'Registri KJSU (terverifikasi)' },
  { kode: 'REG_URONEFRO', fase: 'REGISTRI', nama: 'Registrasi Uronefrologi', playbook: 'Uronefrologi v1.5 (21 Agu 2024)', lingkungan: 'PRODUKSI', sumber: 'Registri KJSU (terverifikasi)' },
];
export const KODE_USECASE = USECASE.map((u) => u.kode);
export const FASE_USECASE = ['SMPK', 'KIA', 'KIA_LANJUT', 'KELAHIRAN', 'GIGI', 'MCU', 'PROGRAM', 'REGISTRI'];

export const KAT = (code, display) => [{ coding: [{ system: CS.obsCategory, code, display }] }];
export const KAT_SURVEY = KAT('survey', 'Survey');
export const KAT_EXAM = KAT('exam', 'Exam');
export const KAT_VITAL = KAT('vital-signs', 'Vital Signs');
export const KAT_LAB = KAT('laboratory', 'Laboratory');
export const KAT_SOSIAL = KAT('social-history', 'Social History');
export const KCT = 'http://terminology.kemkes.go.id/CodeSystem/clinical-term';
export const cc = (system, code, display, text) => clean({ coding: [{ system, code, display }], text });
export const qty = (value, unit, code = unit) => ({ value: Number(value), unit, system: CS.ucum, code });

export const hasilKosong = (warnings = []) => ({ bundle: null, meta: [], warnings, missing: [] });
export const nonaktif = (nama) => hasilKosong([`Use case ${nama} nonaktif (SATUSEHAT → Use Case Program) — data tidak dikirim`]);

/** Use case aktif? (data.useCase.aktif dari tabel satusehat_usecase). */
export const aktif = (data, kode) => Boolean(data?.useCase?.aktif?.[kode]);

/**
 * Collector idempoten lintas kunjungan: kunci "entitas:id:Type" dianggap terkirim bila ada di
 * ctx.sent (kunjungan ini) ATAU data.useCase.sentLintas (resource milik entitas yang sama yang
 * terkirim pada kunjungan lain, mis. kunjungan bayi vs kunjungan ibu).
 */
export function pengumpul(ctx, data) {
  const lintas = data?.useCase?.sentLintas ?? new Map();
  const sent = new Set([...(ctx.sent ?? []), ...lintas.keys()]);
  const sentIds = new Map([...(ctx.sentIds ?? new Map()), ...lintas]);
  const c = collector({ ...ctx, sent, sentIds });
  return { ...c, terkirim: (entitas, id, type) => sentIds.get(kunci(entitas, id, type)) ?? null, hasil: (warnings = [], missing = []) => ({ bundle: c.entries.length ? bundleOf(c.entries) : null, meta: c.meta, warnings, missing }) };
}

/**
 * Kerangka Observation (status final). opsi: subject (Reference), encounter (Reference), performer[],
 * effective (string FHIR), issued, focus[], note (string), interpretation (CodeableConcept), value (objek value[x]).
 */
export function obs({ category, code, subject, encounter, performer, effective, issued, focus, note, interpretation, component, bodySite, value, status = 'final' }) {
  return clean({
    resourceType: 'Observation',
    status,
    category,
    code,
    subject,
    focus,
    encounter,
    effectiveDateTime: effective,
    // issued WAJIB di SATUSEHAT (RuleNumber 10296, uji sandbox) — default = waktu pemeriksaan.
    issued: issued ?? effective,
    performer: performer?.filter(Boolean).length ? performer.filter(Boolean) : undefined,
    bodySite,
    interpretation: interpretation ? [interpretation] : undefined,
    note: note ? [{ text: String(note).slice(0, 2000) }] : undefined,
    component: component?.length ? component : undefined,
    ...(value ?? {}),
  });
}

/** Ya/Tidak/Tidak diketahui (SNOMED, dipakai SMPK & Data Kelahiran). */
export const YA_TIDAK = {
  YA: { system: CS.snomed, code: '373066001', display: 'Yes' },
  TIDAK: { system: CS.snomed, code: '373067005', display: 'No' },
  TIDAK_TAHU: { system: CS.snomed, code: '261665006', display: 'Unknown' },
};
