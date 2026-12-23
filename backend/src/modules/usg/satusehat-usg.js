/**
 * BUILDER SATUSEHAT — Observation biometri janin dari laporan USG obstetri FINAL. Fungsi MURNI,
 * diuji di tests/usg-satusehat.test.js. BELUM didaftarkan ke modules/satusehat (berkas bersama,
 * use case ANC/PNC — builders/kia-lanjut.js); kunci idempoten yang disarankan: `usg_<LOINC>` (id usg_pemeriksaan).
 *
 * Kode LOINC diverifikasi lewat tx.fhir.org CodeSystem/$lookup (2026-11-29):
 *   11957-8 Fetal Crown Rump length US           11820-8 Fetal Head Diameter.biparietal US
 *   11984-2 Fetal Head Circumference US          11979-2 Fetal Abdomen Circumference US
 *   11963-6 Fetal Femur diaphysis [Length] US    11727-5 Fetal Body weight estimated by US
 *   11948-7 Fetal Heart rate US                  11627-7 Fetal Amniotic fluid index.sum derived by US
 *   11961-0 Cervix [Length] US                   11878-6 Number of fetuses by US
 *   33069-6 Fetal nuchal translucency measured by US
 *   11888-5 Gestational age US composite estimate 11781-2 Delivery date US composite estimate
 *   72155-5 Position in womb Fetus [RHEA] (presentasi; SNOMED sama dengan builder ANC)
 *
 * Kehamilan kembar: Observation per janin tidak dikirim (FHIR Observation.focus/bodySite janin belum
 * ditetapkan playbook SATUSEHAT) → hanya jumlah janin + UK/HPL USG, dengan peringatan.
 * ASUMSI (uji di sandbox sebelum produksi): kategori 'exam'; satuan UCUM mm / cm / g / wk / {beats}/min.
 */
import { CS, fhirDateTime } from '../satusehat/fhir.util.js';
import { KAT_EXAM, cc, obs, qty } from '../satusehat/builders/usecase-dasar.js';
import { PRESENTASI_SNOMED } from '../kia-maternal/satusehat-anc.js';

export const LOINC_USG = {
  crl_mm: ['11957-8', 'Fetal Crown Rump length US', 'mm'],
  bpd_mm: ['11820-8', 'Fetal Head Diameter.biparietal US', 'mm'],
  hc_mm: ['11984-2', 'Fetal Head Circumference US', 'mm'],
  ac_mm: ['11979-2', 'Fetal Abdomen Circumference US', 'mm'],
  fl_mm: ['11963-6', 'Fetal Femur diaphysis [Length] US', 'mm'],
  nt_mm: ['33069-6', 'Fetal nuchal translucency measured by US', 'mm'],
};
export const LOINC_TBJ = ['11727-5', 'Fetal Body weight estimated by US'];
export const LOINC_DJJ = ['11948-7', 'Fetal Heart rate US'];
export const LOINC_AFI = ['11627-7', 'Fetal Amniotic fluid index.sum derived by US'];
export const LOINC_SERVIKS = ['11961-0', 'Cervix [Length] US'];
export const LOINC_JUMLAH_JANIN = ['11878-6', 'Number of fetuses by US'];
export const LOINC_UK_USG = ['11888-5', 'Gestational age US composite estimate'];
export const LOINC_HPL_USG = ['11781-2', 'Delivery date US composite estimate'];

const angka = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/**
 * @param {{ usg: object, hitung: object, subject: object, encounter: object, performer?: object|null }} p
 *   usg = baris usg_pemeriksaan (detail sudah di-parse), hitung = hitungObstetri(...)
 * @returns {{ resources: object[], warnings: string[] }}
 */
export function observasiUsg({ usg, hitung, subject, encounter, performer = null }) {
  const warnings = [];
  if (usg.jenis !== 'OBSTETRI') return { resources: [], warnings: ['Hanya USG obstetri yang dipetakan ke Observation SATUSEHAT'] };
  if (usg.status !== 'FINAL') return { resources: [], warnings: ['Laporan USG belum final — tidak dikirim'] };
  const effective = fhirDateTime(usg.waktu);
  const dasar = { category: KAT_EXAM, subject, encounter, effective, performer: [performer] };
  const out = [];
  const add = (code, display, value) => out.push(obs({ ...dasar, code: cc(CS.loinc, code, display), value }));
  const janin = usg.detail?.janin ?? [];
  add(...LOINC_JUMLAH_JANIN, { valueInteger: janin.length || 1 });
  if (angka(hitung?.uk_usg_hari) !== null) add(...LOINC_UK_USG, { valueQuantity: qty(Math.round((hitung.uk_usg_hari / 7) * 10) / 10, 'wk') });
  if (hitung?.hpl_usg) add(...LOINC_HPL_USG, { valueDateTime: fhirDateTime(hitung.hpl_usg) });
  if (janin.length === 1) {
    const j = janin[0];
    for (const [f, [code, display, unit]] of Object.entries(LOINC_USG)) if (angka(j[f]) !== null) add(code, display, { valueQuantity: qty(j[f], unit) });
    const tbj = hitung?.janin?.[0]?.tbj?.gram;
    if (angka(tbj) !== null) add(...LOINC_TBJ, { valueQuantity: qty(tbj, 'g') });
    if (angka(j.djj) !== null) add(...LOINC_DJJ, { valueQuantity: qty(j.djj, '{beats}/min') });
    const pres = PRESENTASI_SNOMED[j.presentasi];
    if (pres) add('72155-5', 'Position in womb Fetus [RHEA]', { valueCodeableConcept: cc(CS.snomed, pres[0], pres[1]) });
    if (angka(hitung?.afi_cm) !== null) add(...LOINC_AFI, { valueQuantity: qty(hitung.afi_cm, 'cm') });
  } else if (janin.length > 1) {
    warnings.push(`Kehamilan kembar (${janin.length} janin): biometri per janin tidak dikirim — penanda janin (focus) belum ditetapkan SATUSEHAT`);
  }
  if (angka(usg.detail?.serviks?.panjang_mm) !== null) add(...LOINC_SERVIKS, { valueQuantity: qty(usg.detail.serviks.panjang_mm, 'mm') });
  return { resources: out, warnings };
}
