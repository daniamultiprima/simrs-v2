/**
 * TABEL KONFIGURASI KATEGORI STATUS GIZI ANAK (fungsi murni, tanpa database).
 *
 * Sumber utama — DIVERIFIKASI dari salinan resmi Berita Negara 2020 No. 7
 * (https://www.peraturan.go.id/files/bn7-2020.pdf, Lampiran Bab I huruf B "Kategori dan Ambang Batas
 * Status Gizi Anak", hlm. 14–15) — Permenkes 2/2020 tentang Standar Antropometri Anak:
 *   BB/U 0–60 bln      : < −3 SD BB sangat kurang · −3 s.d. < −2 BB kurang · −2 s.d. +1 BB normal · > +1 risiko BB lebih¹
 *   PB/U-TB/U 0–60 bln : < −3 sangat pendek · −3 s.d. < −2 pendek · −2 s.d. +3 normal · > +3 tinggi²
 *   BB/PB-BB/TB 0–60   : < −3 gizi buruk · −3 s.d. < −2 gizi kurang · −2 s.d. +1 gizi baik ·
 *                        > +1 s.d. +2 berisiko gizi lebih · > +2 s.d. +3 gizi lebih · > +3 obesitas
 *   IMT/U 0–60 bln     : sama dengan BB/PB-BB/TB (catatan ³: diagnosis gizi buruk/kurang tetap memakai BB/PB-BB/TB)
 *   IMT/U 5–18 th      : < −3 gizi buruk · −3 s.d. < −2 gizi kurang · −2 s.d. +1 gizi baik · +1 s.d. +2 gizi lebih · > +2 obesitas
 *
 * Indeks yang TIDAK diberi kategori oleh Permenkes 2/2020 (ditandai `sumber` berbeda):
 *   - TB/U 5–18 th: Pasal 4 hanya mengatur IMT/U untuk 5–18 th. Di sini dipakai ambang PB/U-TB/U balita
 *     sebagai ACUAN (sesuai interpretasi WHO 2007: < −2 SD pendek, < −3 SD sangat pendek) — perlu konfirmasi klinis.
 *   - BB/U 5–10 th: z-skor dihitung (WHO 2007) tetapi TANPA kategori — Permenkes memakai IMT/U untuk umur > 5 th.
 *   - LK/U: konvensi klinis ±2 SD (mikrosefali/makrosefali) — bukan dari Permenkes 2/2020.
 *   - LiLA/U: z-skor saja; ambang LiLA absolut < 11,5 cm (6–59 bln) mengikuti modul gizi (gizi-anak.rules.js).
 *
 * Batas: `atas` = batas atas kategori; `inklusif` true → z ≤ atas, false → z < atas. Baris terakhir `atas: null`.
 */

const PMK = 'Permenkes 2/2020 Lampiran Bab I huruf B';

/** @typedef {{ kode: string, label: string, atas: number|null, inklusif: boolean, tone: 'danger'|'warning'|'success'|'info' }} Batas */

const GIZI_BALITA = [
  { kode: 'GIZI_BURUK', label: 'Gizi buruk (severely wasted)', atas: -3, inklusif: false, tone: 'danger' },
  { kode: 'GIZI_KURANG', label: 'Gizi kurang (wasted)', atas: -2, inklusif: false, tone: 'warning' },
  { kode: 'GIZI_BAIK', label: 'Gizi baik (normal)', atas: 1, inklusif: true, tone: 'success' },
  { kode: 'RISIKO_GIZI_LEBIH', label: 'Berisiko gizi lebih', atas: 2, inklusif: true, tone: 'info' },
  { kode: 'GIZI_LEBIH', label: 'Gizi lebih (overweight)', atas: 3, inklusif: true, tone: 'warning' },
  { kode: 'OBESITAS', label: 'Obesitas (obese)', atas: null, inklusif: false, tone: 'danger' },
];

const TB_U = [
  { kode: 'SANGAT_PENDEK', label: 'Sangat pendek (severely stunted)', atas: -3, inklusif: false, tone: 'danger' },
  { kode: 'PENDEK', label: 'Pendek (stunted)', atas: -2, inklusif: false, tone: 'warning' },
  { kode: 'NORMAL', label: 'Normal', atas: 3, inklusif: true, tone: 'success' },
  { kode: 'TINGGI', label: 'Tinggi', atas: null, inklusif: false, tone: 'info' },
];

/**
 * Kunci: `<indikator>.<kelompok>` — kelompok BALITA (0–< 60 bln, WHO 2006) / ANAK (60 bln–18 th, WHO 2007).
 * @type {Record<string, { indeks: string, umur: string, sumber: string, batas: Batas[] }>}
 */
export const KATEGORI = {
  'bb_u.BALITA': {
    indeks: 'BB/U',
    umur: '0–60 bulan',
    sumber: PMK,
    batas: [
      { kode: 'SANGAT_KURANG', label: 'Berat badan sangat kurang (severely underweight)', atas: -3, inklusif: false, tone: 'danger' },
      { kode: 'KURANG', label: 'Berat badan kurang (underweight)', atas: -2, inklusif: false, tone: 'warning' },
      { kode: 'NORMAL', label: 'Berat badan normal', atas: 1, inklusif: true, tone: 'success' },
      { kode: 'RISIKO_LEBIH', label: 'Risiko berat badan lebih', atas: null, inklusif: false, tone: 'info' },
    ],
  },
  'tb_u.BALITA': { indeks: 'PB/U atau TB/U', umur: '0–60 bulan', sumber: PMK, batas: TB_U },
  'bb_tb.BALITA': { indeks: 'BB/PB atau BB/TB', umur: '0–60 bulan', sumber: PMK, batas: GIZI_BALITA },
  'imt_u.BALITA': { indeks: 'IMT/U', umur: '0–60 bulan', sumber: PMK, batas: GIZI_BALITA },
  'imt_u.ANAK': {
    indeks: 'IMT/U',
    umur: '> 5–18 tahun',
    sumber: PMK,
    batas: [
      { kode: 'GIZI_BURUK', label: 'Gizi buruk (severely thinness)', atas: -3, inklusif: false, tone: 'danger' },
      { kode: 'GIZI_KURANG', label: 'Gizi kurang (thinness)', atas: -2, inklusif: false, tone: 'warning' },
      { kode: 'GIZI_BAIK', label: 'Gizi baik (normal)', atas: 1, inklusif: true, tone: 'success' },
      { kode: 'GIZI_LEBIH', label: 'Gizi lebih (overweight)', atas: 2, inklusif: true, tone: 'warning' },
      { kode: 'OBESITAS', label: 'Obesitas (obese)', atas: null, inklusif: false, tone: 'danger' },
    ],
  },
  'tb_u.ANAK': {
    indeks: 'TB/U',
    umur: '> 5–18 tahun',
    sumber: 'ACUAN — tidak diatur Permenkes 2/2020; ambang PB/U-TB/U balita (WHO 2007: < −2 SD pendek) — perlu konfirmasi',
    batas: TB_U,
  },
  'lk_u.BALITA': {
    indeks: 'LK/U',
    umur: '0–60 bulan',
    sumber: 'Konvensi klinis WHO LK/U ±2 SD — bukan dari Permenkes 2/2020',
    batas: [
      { kode: 'MIKROSEFALI', label: 'LK < −2 SD (mikrosefali?)', atas: -2, inklusif: false, tone: 'warning' },
      { kode: 'NORMAL', label: 'LK normal', atas: 2, inklusif: true, tone: 'success' },
      { kode: 'MAKROSEFALI', label: 'LK > +2 SD (makrosefali?)', atas: null, inklusif: false, tone: 'warning' },
    ],
  },
};

/** Batas rentang z-skor "wajar" WHO (di luarnya kemungkinan salah ukur/input) — anthro & anthroplus. */
export const BATAS_FLAG = {
  bb_u: [-6, 5],
  tb_u: [-6, 6],
  bb_tb: [-5, 5],
  imt_u: [-5, 5],
  lk_u: [-5, 5],
  lila_u: [-5, 5],
};

/** Klasifikasi z-skor → { kode, label, tone, sumber } | null bila tidak ada kategori untuk indeks/umur ini. */
export function kategori(indikator, kelompok, z) {
  const cfg = KATEGORI[`${indikator}.${kelompok}`];
  if (!cfg || z === null || z === undefined || !Number.isFinite(Number(z))) return null;
  const n = Number(z);
  const b = cfg.batas.find((x) => x.atas === null || (x.inklusif ? n <= x.atas : n < x.atas));
  return { kode: b.kode, label: b.label, tone: b.tone, sumber: cfg.sumber };
}

/** Label kategori dari kode tersimpan (untuk daftar/CSV). */
export function labelKategori(indikator, kelompok, kode) {
  if (!kode) return null;
  return KATEGORI[`${indikator}.${kelompok}`]?.batas.find((b) => b.kode === kode)?.label ?? kode;
}
