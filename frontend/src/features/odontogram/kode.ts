/**
 * KODE ODONTOGRAM — cermin dari backend/src/modules/odontogram/odontogram.kode.js
 * (sumber kebenaran tetap server: validasi & DMF dihitung ulang saat simpan).
 * Dipakai untuk menggambar odontogram & menampilkan DMF-T secara langsung.
 */

export type Lingkup = "PERMUKAAN" | "GIGI";
export type Dmf = "D" | "F" | "M" | "X" | null;
export type Kondisi = { label: string; lingkup: Lingkup; dmf: Dmf; warna?: string };
export type Permukaan = "M" | "D" | "O" | "I" | "B" | "V" | "P" | "L";
export type GigiData = { gigi: number; kondisi: string | null; permukaan: Partial<Record<Permukaan, string>> | null; catatan: string | null };

export const KONDISI: Record<string, Kondisi> = {
  car: { label: "Karies", lingkup: "PERMUKAAN", dmf: "D", warna: "#dc2626" },
  amf: { label: "Tumpatan amalgam", lingkup: "PERMUKAAN", dmf: "F", warna: "#374151" },
  gif: { label: "Tumpatan glass ionomer", lingkup: "PERMUKAAN", dmf: "F", warna: "#0d9488" },
  cof: { label: "Tumpatan komposit", lingkup: "PERMUKAAN", dmf: "F", warna: "#2563eb" },
  fis: { label: "Pit & fissure sealant", lingkup: "PERMUKAAN", dmf: null, warna: "#16a34a" },
  inl: { label: "Inlay", lingkup: "PERMUKAAN", dmf: "F", warna: "#7c3aed" },
  onl: { label: "Onlay", lingkup: "PERMUKAAN", dmf: "F", warna: "#9333ea" },
  non: { label: "Tidak diketahui", lingkup: "GIGI", dmf: null },
  une: { label: "Belum erupsi", lingkup: "GIGI", dmf: null },
  pre: { label: "Erupsi sebagian", lingkup: "GIGI", dmf: null },
  ano: { label: "Anomali", lingkup: "GIGI", dmf: null },
  cfr: { label: "Fraktur mahkota", lingkup: "GIGI", dmf: null },
  nvt: { label: "Gigi non-vital", lingkup: "GIGI", dmf: null },
  rrx: { label: "Sisa akar", lingkup: "GIGI", dmf: "X" },
  mis: { label: "Gigi hilang", lingkup: "GIGI", dmf: "M" },
  rct: { label: "Perawatan saluran akar", lingkup: "GIGI", dmf: null },
  fmc: { label: "Mahkota logam penuh", lingkup: "GIGI", dmf: "F" },
  poc: { label: "Mahkota porselen", lingkup: "GIGI", dmf: "F" },
  mpc: { label: "Mahkota metal-porselen", lingkup: "GIGI", dmf: "F" },
  gmc: { label: "Mahkota emas", lingkup: "GIGI", dmf: "F" },
  ipx: { label: "Implan", lingkup: "GIGI", dmf: "M" },
  meb: { label: "Jembatan logam", lingkup: "GIGI", dmf: "F" },
  pob: { label: "Jembatan porselen", lingkup: "GIGI", dmf: "F" },
  pon: { label: "Pontik", lingkup: "GIGI", dmf: "M" },
  abu: { label: "Abutmen", lingkup: "GIGI", dmf: "F" },
  prd: { label: "Gigi tiruan sebagian lepasan", lingkup: "GIGI", dmf: "M" },
  fld: { label: "Gigi tiruan penuh lepasan", lingkup: "GIGI", dmf: "M" },
  acr: { label: "Gigi tiruan akrilik", lingkup: "GIGI", dmf: "M" },
  mig: { label: "Migrasi", lingkup: "GIGI", dmf: null },
  rot: { label: "Rotasi", lingkup: "GIGI", dmf: null },
};

export const LABEL_PERMUKAAN: Record<Permukaan, string> = { M: "Mesial", D: "Distal", O: "Oklusal", I: "Insisal", B: "Bukal", V: "Vestibular", P: "Palatal", L: "Lingual" };
export const KODE_PERMUKAAN = Object.entries(KONDISI).filter(([, k]) => k.lingkup === "PERMUKAAN").map(([kode, k]) => ({ value: kode, label: `${kode} — ${k.label}` }));
export const KODE_GIGI = Object.entries(KONDISI).filter(([, k]) => k.lingkup === "GIGI").map(([kode, k]) => ({ value: kode, label: `${kode} — ${k.label}` }));
/** Kondisi gigi yang tidak memiliki permukaan untuk dicatat. */
export const TANPA_PERMUKAAN = new Set(["mis", "une", "pon", "ipx", "prd", "fld", "acr"]);

export const isSulung = (g: number) => Math.floor(g / 10) >= 5;
export const isRahangAtas = (g: number) => [1, 2, 5, 6].includes(Math.floor(g / 10));
export const isAnterior = (g: number) => g % 10 <= 3;
/** Gigi di separuh KIRI bagan (sisi kanan pasien): kuadran 1, 4, 5, 8. */
export const diKiriBagan = (g: number) => [1, 4, 5, 8].includes(Math.floor(g / 10));

export function permukaanGigi(g: number): Permukaan[] {
  return ["M", "D", isAnterior(g) ? "I" : "O", isAnterior(g) ? "V" : "B", isRahangAtas(g) ? "P" : "L"];
}

export type Region = "atas" | "bawah" | "kiri" | "kanan" | "tengah";
/** Peta wilayah kotak gigi pada bagan → permukaan anatomis. */
export function regionKePermukaan(g: number, r: Region): Permukaan {
  const fasial: Permukaan = isAnterior(g) ? "V" : "B";
  const lingual: Permukaan = isRahangAtas(g) ? "P" : "L";
  if (r === "tengah") return isAnterior(g) ? "I" : "O";
  if (r === "atas") return isRahangAtas(g) ? fasial : lingual;
  if (r === "bawah") return isRahangAtas(g) ? lingual : fasial;
  if (r === "kiri") return diKiriBagan(g) ? "D" : "M";
  return diKiriBagan(g) ? "M" : "D";
}

/** Baris bagan odontogram (urutan tampil kiri → kanan). */
export const BARIS: number[][] = [
  [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28],
  [55, 54, 53, 52, 51, 61, 62, 63, 64, 65],
  [85, 84, 83, 82, 81, 71, 72, 73, 74, 75],
  [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38],
];

/** DMF-T & def-t — aturan sama persis dengan server (prioritas D > F > M per gigi). */
export function hitungDmf(list: GigiData[]) {
  const o = { d_tetap: 0, m_tetap: 0, f_tetap: 0, d_sulung: 0, e_sulung: 0, f_sulung: 0 };
  for (const it of list) {
    const kats = new Set<string>();
    if (it.kondisi && KONDISI[it.kondisi]?.dmf) kats.add(KONDISI[it.kondisi].dmf as string);
    for (const k of Object.values(it.permukaan ?? {})) if (k && KONDISI[k]?.dmf) kats.add(KONDISI[k].dmf as string);
    if (!kats.size) continue;
    if (isSulung(it.gigi)) {
      if (kats.has("D")) o.d_sulung++;
      else if (kats.has("X")) o.e_sulung++;
      else if (kats.has("F")) o.f_sulung++;
    } else if (kats.has("D") || kats.has("X")) o.d_tetap++;
    else if (kats.has("F")) o.f_tetap++;
    else if (kats.has("M")) o.m_tetap++;
  }
  return { ...o, dmft: o.d_tetap + o.m_tetap + o.f_tetap, deft: o.d_sulung + o.e_sulung + o.f_sulung };
}

export const OKLUSI = [
  { value: "NORMAL_BITE", label: "Normal bite" },
  { value: "CROSS_BITE", label: "Cross bite" },
  { value: "STEEP_BITE", label: "Steep bite" },
];
export const TORUS_PALATINUS = [
  { value: "TIDAK_ADA", label: "Tidak ada" },
  { value: "KECIL", label: "Kecil" },
  { value: "SEDANG", label: "Sedang" },
  { value: "BESAR", label: "Besar" },
  { value: "MULTIPEL", label: "Multipel" },
];
export const TORUS_MANDIBULARIS = [
  { value: "TIDAK_ADA", label: "Tidak ada" },
  { value: "SISI_KIRI", label: "Sisi kiri" },
  { value: "SISI_KANAN", label: "Sisi kanan" },
  { value: "KEDUA_SISI", label: "Kedua sisi" },
];
export const PALATUM = [
  { value: "DALAM", label: "Dalam" },
  { value: "SEDANG", label: "Sedang" },
  { value: "RENDAH", label: "Rendah" },
];
export const labelDari = (opts: { value: string; label: string }[], v?: string | null) => opts.find((o) => o.value === v)?.label ?? "-";
