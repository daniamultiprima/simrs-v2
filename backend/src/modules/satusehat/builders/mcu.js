/**
 * FASE MCU — Medical Check Up (N2-12). Fungsi MURNI.
 *
 * Sumber: Playbook SATUSEHAT MCU v1.0 (6 Okt 2026, PDF di https://satusehat.kemkes.go.id/platform/docs/id/interoperability/mcu/).
 * Hanya variabel yang ADA di v2 (mcu_peserta berstatus SELESAI) dan berpadanan kode:
 *   Status kelaikan  SNOMED 901681000000103 "Assessment of fitness for work" → FIT 160926000 /
 *                    FIT_CATATAN 225891002 / TEMPORARY_UNFIT clinical-term... (Kemkes TK000714) / UNFIT 160910001
 *   Merokok          LOINC 72166-2 (social-history): Tidak 8392000 · Ya 77176002 · Mantan 160617001
 *   Alkohol          LOINC 11331-6 (social-history): Tidak 105542008 · Kadang/Rutin 219006
 *   Lingkar perut    SNOMED 396552003 (cm); interpretasi 248311001 Central obesity (L > 90, P > 80) / N
 *   IMT              LOINC 39156-5 (kg/m2) — dihitung dari TB/BB pos fisik (interpretasi tidak dikirim)
 *   Visus            OD LOINC 98505-1 / OS 98504-4 valueRatio (format "6/6")
 *   Buta warna       SNOMED 193683001: Normal 827066007 · parsial 1208840000 · total 789675009
 * TIDAK dikirim (data v2 tidak cukup/tidak berpadanan; dicatat sebagai peringatan & di laporan):
 * audiometri per frekuensi, spirometri liter absolut, SRQ20, EKG/treadmill, kategori MCU, Composition
 * "Resume MCU" (TK000706) yang mensyaratkan seksi anamnesis/fisik/penunjang lengkap, serviceType
 * Encounter TK000322.
 */
import { CS, fhirDateTime } from '../fhir.util.js';
import { prasyaratDasar, refEncounter, refNakes, refPasien } from './fhir-dasar.js';
import { KAT_EXAM, KAT_SOSIAL, KAT_VITAL, aktif, cc, hasilKosong, nonaktif, obs, pengumpul, qty } from './usecase-dasar.js';

const KT = CS.kemkes;
export const KELAIKAN = {
  FIT: { system: CS.snomed, code: '160926000', display: 'Fit for work' },
  FIT_CATATAN: { system: CS.snomed, code: '225891002', display: 'Fit for work with restrictions' },
  TEMPORARY_UNFIT: { system: KT, code: 'TK000714', display: 'Tidak laik sementara' },
  UNFIT: { system: CS.snomed, code: '160910001', display: 'Unfit for work' },
};
const ROKOK = { tidak: ['8392000', 'Non-smoker'], ya: ['77176002', 'Smoker'], mantan: ['160617001', 'Stopped smoking'] };
export function kodeRokok(v) {
  const s = String(v ?? '').toLowerCase();
  if (!s) return null;
  if (s.startsWith('mantan')) return ROKOK.mantan;
  if (s.startsWith('ya')) return ROKOK.ya;
  if (s.startsWith('tidak')) return ROKOK.tidak;
  return null;
}
export function kodeAlkohol(v) {
  const s = String(v ?? '').toLowerCase();
  if (s.startsWith('tidak')) return ['105542008', 'Non - drinker'];
  if (s.startsWith('kadang') || s.startsWith('rutin')) return ['219006', 'Current drinker'];
  return null;
}
const BUTA_WARNA = { normal: ['827066007', 'Normal color vision'], 'buta warna parsial': ['1208840000', 'Incomplete achromatopsia'], 'buta warna total': ['789675009', 'Complete achromatopsia'] };
/** "6/6" atau "6/60" → valueRatio (m/m); selain format pecahan → null. */
export function rasioVisus(teks) {
  const m = String(teks ?? '').trim().match(/^(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)$/);
  if (!m) return null;
  const a = Number(m[1].replace(',', '.'));
  const b = Number(m[2].replace(',', '.'));
  if (!(a > 0 && b > 0)) return null;
  return { numerator: qty(a, 'm'), denominator: qty(b, 'm') };
}
const angka = (v) => {
  const n = Number(String(v ?? '').replace(',', '.'));
  return v === '' || v == null || !Number.isFinite(n) ? null : n;
};

export function buildMcu(data, ctx) {
  const m = data.useCase?.mcu;
  if (!m) return hasilKosong();
  if (!aktif(data, 'MCU')) return nonaktif('MCU');
  const missing = [];
  const warnings = [];
  prasyaratDasar(data, ctx, missing);
  const encounter = refEncounter(ctx, missing);
  if (!refNakes(m.dokter)) missing.push(`Dokter penyimpul MCU (${m.dokter?.nama ?? '-'}) belum memiliki IHS`);
  if (missing.length) return { bundle: null, meta: [], warnings, missing };
  const c = pengumpul(ctx, data);
  const dasar = { subject: refPasien(data), encounter, performer: [refNakes(m.dokter)], effective: fhirDateTime(m.disimpulkan_at) };
  const d = m.data ?? {};
  const an = d.anamnesis ?? {};
  const fi = d.fisik ?? {};
  const vi = d.visus ?? {};

  if (KELAIKAN[m.kesimpulan]) {
    const note = [m.catatan_kesimpulan, m.saran && `Saran: ${m.saran}`].filter(Boolean).join('\n');
    c.add('mcu_kelaikan', m.id, obs({ ...dasar, category: KAT_EXAM, code: cc(CS.snomed, '901681000000103', 'Assessment of fitness for work'), note: note || undefined, value: { valueCodeableConcept: { coding: [KELAIKAN[m.kesimpulan]] } } }));
  }
  const rokok = kodeRokok(an.merokok);
  if (rokok) c.add('mcu_rokok', m.id, obs({ ...dasar, category: KAT_SOSIAL, code: cc(CS.loinc, '72166-2', 'Tobacco smoking status'), value: { valueCodeableConcept: cc(CS.snomed, rokok[0], rokok[1], an.merokok) } }));
  const alk = kodeAlkohol(an.alkohol);
  if (alk) c.add('mcu_alkohol', m.id, obs({ ...dasar, category: KAT_SOSIAL, code: cc(CS.loinc, '11331-6', 'History of Alcohol use'), value: { valueCodeableConcept: cc(CS.snomed, alk[0], alk[1], an.alkohol) } }));

  const lp = angka(fi.lingkar_perut_cm);
  if (lp != null && lp > 0) {
    const batas = data.useCase?.jenisKelamin === 'P' ? 80 : 90;
    const interp = lp > batas ? cc(CS.snomed, '248311001', 'Central obesity') : cc(CS.interpretation, 'N', 'Normal');
    c.add('mcu_lingkar_perut', m.id, obs({ ...dasar, category: KAT_VITAL, code: cc(CS.snomed, '396552003', 'Abdominal circumference'), interpretation: interp, value: { valueQuantity: qty(lp, 'cm') } }));
  }
  const tb = angka(fi.tinggi_cm);
  const bb = angka(fi.berat_kg);
  if (tb > 0 && bb > 0) {
    const imt = Math.round((bb / (tb / 100) ** 2) * 10) / 10;
    c.add('mcu_imt', m.id, obs({ ...dasar, category: KAT_VITAL, code: cc(CS.loinc, '39156-5', 'Body mass index (BMI) [Ratio]'), value: { valueQuantity: qty(imt, 'kg/m2') } }));
  }
  for (const [k, code, display] of [['od', '98505-1', 'Visual acuity far uncorrected Right eye'], ['os', '98504-4', 'Visual acuity far uncorrected Left eye']]) {
    if (!vi[k]) continue;
    const r = rasioVisus(vi[k]);
    if (r) c.add(`mcu_visus_${k}`, m.id, obs({ ...dasar, category: KAT_EXAM, code: cc(CS.loinc, code, display), value: { valueRatio: r } }));
    else warnings.push(`Visus ${k.toUpperCase()} "${vi[k]}" bukan format pecahan (mis. 6/6) — tidak dikirim`);
  }
  const bw = BUTA_WARNA[String(vi.buta_warna ?? '').toLowerCase()];
  if (bw) c.add('mcu_buta_warna', m.id, obs({ ...dasar, category: KAT_EXAM, code: cc(CS.snomed, '193683001', 'Color blindness'), value: { valueCodeableConcept: cc(CS.snomed, bw[0], bw[1], vi.buta_warna) } }));
  if (d.audiometri || d.spirometri) warnings.push('Audiometri & spirometri tidak dikirim: playbook MCU mensyaratkan nilai per frekuensi / liter absolut yang tidak dicatat di v2');
  return c.hasil(warnings, []);
}
