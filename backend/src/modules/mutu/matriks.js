/**
 * MATRIKS GRADING RISIKO (insiden keselamatan pasien & register risiko).
 *
 * Mengikuti matriks grading yang lazim dipakai di Indonesia (pedoman pelaporan
 * IKP / keselamatan pasien): dampak 1–5 × probabilitas 1–5 →
 *   BIRU  (risiko rendah)   → investigasi sederhana, ≤ 1 minggu
 *   HIJAU (risiko moderat)  → investigasi sederhana, ≤ 2 minggu
 *   KUNING (risiko tinggi)  → RCA, ≤ 45 hari
 *   MERAH (risiko ekstrem)  → RCA, ≤ 45 hari
 * Kejadian SENTINEL selalu MERAH.
 *
 *   dampak:       1 tidak signifikan · 2 minor · 3 moderat · 4 mayor · 5 katastropik
 *   probabilitas: 1 sangat jarang (>5 th/kali) · 2 jarang (2–5 th) · 3 mungkin (1–2 th)
 *                 4 sering (beberapa kali/th) · 5 sangat sering (tiap minggu/bulan)
 */
const M = {
  5: ['HIJAU', 'HIJAU', 'KUNING', 'MERAH', 'MERAH'],
  4: ['HIJAU', 'HIJAU', 'KUNING', 'MERAH', 'MERAH'],
  3: ['BIRU', 'HIJAU', 'KUNING', 'MERAH', 'MERAH'],
  2: ['BIRU', 'BIRU', 'HIJAU', 'KUNING', 'MERAH'],
  1: ['BIRU', 'BIRU', 'HIJAU', 'KUNING', 'MERAH'],
};

export const TINDAK = {
  BIRU: { label: 'Risiko rendah', investigasi: 'SEDERHANA', hari: 7 },
  HIJAU: { label: 'Risiko moderat', investigasi: 'SEDERHANA', hari: 14 },
  KUNING: { label: 'Risiko tinggi', investigasi: 'RCA', hari: 45 },
  MERAH: { label: 'Risiko ekstrem', investigasi: 'RCA', hari: 45 },
};

/** @returns {'BIRU'|'HIJAU'|'KUNING'|'MERAH'} */
export function gradingRisiko(dampak, probabilitas, jenis) {
  if (jenis === 'SENTINEL') return 'MERAH';
  const d = Math.min(5, Math.max(1, Math.round(Number(dampak))));
  const p = Math.min(5, Math.max(1, Math.round(Number(probabilitas))));
  return M[p][d - 1];
}

/** Matriks lengkap untuk ditampilkan di UI (baris = probabilitas 5→1). */
export function matriksUntukUi() {
  return [5, 4, 3, 2, 1].map((p) => ({ probabilitas: p, sel: M[p].map((g, i) => ({ dampak: i + 1, grading: g })) }));
}
