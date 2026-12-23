/**
 * LOGIKA MURNI SKRINING GIZI & SISA MAKANAN (tanpa akses database — mudah diuji).
 *
 * Instrumen skrining (formulir dinamis, lihat database/seeds/form-templates.js):
 *   - MST  (Malnutrition Screening Tool) — dewasa RJ/IGD/RI.
 *          Ferguson M dkk. Nutrition 1999;15(6):458-64. Skor ≥ 2 = berisiko.
 *   - NRS-2002 (Nutritional Risk Screening) — dewasa rawat inap (rekomendasi ESPEN).
 *          Kondrup J dkk. Clin Nutr 2003;22(3):321-36 & ESPEN Guidelines for Nutrition
 *          Screening 2002, Clin Nutr 2003;22(4):415-21.
 *          Skor = gangguan status gizi (0–3) + keparahan penyakit (0–3) + 1 bila usia ≥ 70.
 *          Skor ≥ 3 = berisiko → rencana asuhan gizi; < 3 = skrining ulang tiap minggu.
 *   - STRONGkids — anak 1 bulan s.d. 18 tahun.
 *          Hulst JM dkk. Clin Nutr 2010;29(1):106-11.
 *          4 butir: klinis subjektif (1) · penyakit risiko tinggi (2) · asupan/kehilangan (1)
 *          · penurunan BB / BB tidak naik (1). 0 rendah · 1–3 sedang · 4–5 tinggi.
 *
 * Sisa makanan: metode Comstock 6 poin (Comstock EM dkk. J Am Diet Assoc 1981;79:290-6)
 *   0 (habis) · 25 · 50 · 75 · 95 (hanya dimakan ±1 sendok) · 100 (utuh).
 *   Asupan = 100 − sisa. Sisa > 20 % dipakai sebagai indikator (SPM RS — KMK 129/2008:
 *   "sisa makanan yang tidak termakan oleh pasien ≤ 20 %").
 */

/** Kode template formulir → id section yang memuat skor (`_skor_<id>`). */
export const INSTRUMEN_SKRINING = {
  SKRINING_GIZI_MST: { section: 'mst', nama: 'MST' },
  SKRINING_GIZI_NRS2002: { section: 'nrs2002', nama: 'NRS-2002' },
  SKRINING_GIZI_STRONGKIDS: { section: 'strongkids', nama: 'STRONGkids' },
};
export const KODE_SKRINING = Object.keys(INSTRUMEN_SKRINING);

/** Kategori risiko per instrumen dari total skor. */
export function kategoriRisiko(kode, total) {
  const t = Number(total);
  if (!Number.isFinite(t) || t < 0) return null;
  switch (kode) {
    case 'SKRINING_GIZI_MST':
      return t >= 2 ? { risiko: 'TINGGI', berisiko: true, label: 'Berisiko malnutrisi — rujuk ahli gizi' } : { risiko: 'RENDAH', berisiko: false, label: 'Tidak berisiko malnutrisi' };
    case 'SKRINING_GIZI_NRS2002':
      return t >= 3
        ? { risiko: 'TINGGI', berisiko: true, label: 'Berisiko malnutrisi — susun rencana asuhan gizi' }
        : { risiko: 'RENDAH', berisiko: false, label: 'Tidak berisiko — skrining ulang tiap minggu' };
    case 'SKRINING_GIZI_STRONGKIDS':
      if (t >= 4) return { risiko: 'TINGGI', berisiko: true, label: 'Risiko tinggi — konsultasi dokter & ahli gizi' };
      if (t >= 1) return { risiko: 'SEDANG', berisiko: true, label: 'Risiko sedang — pantau BB 2×/minggu, evaluasi ulang 1 minggu' };
      return { risiko: 'RENDAH', berisiko: false, label: 'Risiko rendah — skrining ulang tiap minggu' };
    default:
      return null;
  }
}

/** MST: penurunan BB (tidak 0 · tidak yakin 2 · 1–5 kg 1 · 6–10 kg 2 · 11–15 kg 3 · >15 kg 4) + nafsu makan turun (1). */
export function hitungMst({ penurunan_bb, nafsu_makan } = {}) {
  const bb = { tidak: 0, tidak_yakin: 2, '1-5': 1, '6-10': 2, '11-15': 3, '>15': 4 }[penurunan_bb] ?? 0;
  return bb + (nafsu_makan === 'ya' ? 1 : 0);
}

/** NRS-2002 skrining lanjut: status gizi 0–3 + keparahan penyakit 0–3 + usia ≥ 70 tahun (1). */
export function hitungNrs2002({ status_gizi = 0, keparahan_penyakit = 0, umur_tahun = null } = {}) {
  const sg = Math.min(3, Math.max(0, Number(status_gizi) || 0));
  const kp = Math.min(3, Math.max(0, Number(keparahan_penyakit) || 0));
  return sg + kp + (Number(umur_tahun) >= 70 ? 1 : 0);
}

/** STRONGkids: klinis subjektif 1 · penyakit risiko tinggi 2 · asupan/kehilangan 1 · BB turun 1 (maks 5). */
export function hitungStrongkids({ klinis = false, penyakit = false, asupan = false, berat_badan = false } = {}) {
  return (klinis ? 1 : 0) + (penyakit ? 2 : 0) + (asupan ? 1 : 0) + (berat_badan ? 1 : 0);
}

/**
 * Ringkas hasil skrining dari isian formulir dinamis (data asesmen tersimpan).
 * @returns {{ kode, instrumen, total, kategori, risiko, berisiko } | null}
 */
export function ringkasSkrining(kode, data) {
  const inst = INSTRUMEN_SKRINING[kode];
  if (!inst || !data) return null;
  const d = typeof data === 'string' ? safeJson(data) : data;
  const skor = d?.[`_skor_${inst.section}`];
  const total = typeof skor === 'object' && skor !== null ? Number(skor.total) : Number(skor);
  if (!Number.isFinite(total)) return null;
  const k = kategoriRisiko(kode, total);
  return { kode, instrumen: inst.nama, total, kategori: k?.label ?? null, risiko: k?.risiko ?? null, berisiko: Boolean(k?.berisiko) };
}

function safeJson(s) {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

/** Instrumen yang disarankan menurut umur & jenis rawat. */
export function instrumenDisarankan(umurTahun, jenisKunjungan) {
  if (umurTahun != null && Number(umurTahun) < 18) return 'SKRINING_GIZI_STRONGKIDS';
  return jenisKunjungan === 'RI' ? 'SKRINING_GIZI_NRS2002' : 'SKRINING_GIZI_MST';
}

// ---- Sisa makanan (Comstock) -------------------------------------------------
export const SKALA_COMSTOCK = [0, 25, 50, 75, 95, 100];
export const KOMPONEN_MAKANAN = ['pokok', 'hewani', 'nabati', 'sayur', 'buah'];
/** Ambang SPM RS: sisa makanan pasien ≤ 20 %. */
export const AMBANG_SISA_PERSEN = 20;

export const validSisa = (v) => v === null || SKALA_COMSTOCK.includes(Number(v));

/** Rata-rata sisa (%) dari daftar nilai Comstock; null bila kosong. */
export function rataSisa(list) {
  const vals = (list ?? []).filter((v) => v !== null && v !== undefined && v !== '').map(Number).filter((n) => Number.isFinite(n));
  if (!vals.length) return null;
  return Math.round((vals.reduce((s, n) => s + n, 0) / vals.length) * 10) / 10;
}

/**
 * Sisa porsi keseluruhan dari sisa per komponen (rata-rata komponen yang diisi).
 * Dipakai bila petugas mengisi per komponen tetapi tidak mengisi sisa total.
 */
export function sisaDariKomponen(komponen) {
  if (!komponen || typeof komponen !== 'object') return null;
  const r = rataSisa(KOMPONEN_MAKANAN.map((k) => komponen[k]));
  if (r === null) return null;
  // Bulatkan ke skala Comstock terdekat agar konsisten dengan CHECK constraint.
  return SKALA_COMSTOCK.reduce((best, s) => (Math.abs(s - r) < Math.abs(best - r) ? s : best), 0);
}
