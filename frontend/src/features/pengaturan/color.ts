/**
 * Utilitas warna untuk pengecekan aksesibilitas (WCAG 2.1).
 * Teks putih di atas tombol warna utama harus kontras ≥ 4.5 : 1 (AA)
 * agar terbaca oleh pengguna dengan gangguan penglihatan & di layar redup.
 */

function channel(c: number) {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** Luminansi relatif dari warna hex #RRGGBB. */
export function luminance(hex: string) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return 0;
  const [r, g, b] = [m[1], m[2], m[3]].map((x) => parseInt(x, 16));
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** Rasio kontras dua warna (1–21). */
export function contrastRatio(a: string, b: string) {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

export const isHex = (v: string) => /^#[0-9a-fA-F]{6}$/.test(v);

/** Palet siap pakai — semuanya lolos kontras AA dengan teks putih. */
export const COLOR_PRESETS = [
  { name: "Teal", hex: "#0E7C86" },
  { name: "Biru", hex: "#1D4ED8" },
  { name: "Langit", hex: "#0369A1" },
  { name: "Indigo", hex: "#4338CA" },
  { name: "Ungu", hex: "#7E22CE" },
  { name: "Hijau", hex: "#15803D" },
  { name: "Zamrud", hex: "#047857" },
  { name: "Merah", hex: "#B91C1C" },
  { name: "Mawar", hex: "#BE123C" },
  { name: "Jingga", hex: "#C2410C" },
  { name: "Cokelat", hex: "#92400E" },
  { name: "Grafit", hex: "#334155" },
];

export const ACCENT_PRESETS = ["#F59E0B", "#EAB308", "#10B981", "#06B6D4", "#EC4899", "#F97316", "#8B5CF6", "#64748B"];
