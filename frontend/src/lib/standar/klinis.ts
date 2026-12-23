/**
 * STANDAR KODE KLINIS & SATUAN.
 *
 *  - ICD-10 (WHO, versi 2010 dipakai Kemenkes/INA-CBG) : "A00"–"Z99" + ".x[x]", mis. "E11.9".
 *  - ICD-9-CM (prosedur, 2010)                          : "NN" atau "NN.N[N]", mis. "87.44".
 *  - LOINC                                              : "NNNNN-N" dengan digit cek Mod 10, mis. "8480-6".
 *  - SNOMED CT (Indonesia anggota SNOMED International)  : SCTID 6–18 digit, digit cek Verhoeff.
 *  - KFA (Kamus Farmasi & Alat Kesehatan, SATUSEHAT)    : 8 digit; 91 zat aktif (BZA), 92 produk
 *                                                          virtual (POV), 93 produk aktual (POA); alkes 8xxxxxxx.
 *  - ATC (WHO)                                          : "A10BA02" (5 tingkat; tingkat lebih pendek diterima).
 *  - Satuan                                             : UCUM (http://unitsofmeasure.org), mis. "mm[Hg]", "Cel".
 *  - Rute pemberian obat                                : kode rute WHO ATC/DDD (dipakai SATUSEHAT) + SNOMED CT.
 *
 * FILE SUMBER BERSAMA — salinan backend dibangkitkan oleh backend/scripts/sinkron-standar.mjs.
 */

// ---------------------------------------------------------------------------
// ICD
// ---------------------------------------------------------------------------

/** "e119" / "E11.9" / "e11,9" → "E11.9". Tidak berpola ICD-10 → null. */
export function normalIcd10(v: unknown): string | null {
  const s = String(v ?? "").trim().toUpperCase().replace(",", ".").replace(/\s/g, "");
  const m = /^([A-Z]\d{2})\.?([0-9A-Z]{0,2})([*†+!]?)$/.exec(s);
  if (!m) return null;
  return `${m[1]}${m[2] ? `.${m[2]}` : ""}${m[3]}`;
}
export function validIcd10(v: unknown): boolean {
  return normalIcd10(v) !== null && /^[A-Z]\d{2}(\.[0-9A-Z]{1,2})?[*†+!]?$/.test(String(v ?? "").trim());
}

/**
 * "8744" / "87.44" → "87.44"; "99" → "99"; "91799" → "91.799". Tidak berpola ICD-9-CM → null.
 * ICD-9-CM IM (Indonesian Modification, dipakai iDRG — Manual E-Klaim 5.10.x) memuat kode
 * 3 desimal (mis. 91.799), selain ICD-9-CM 2010 (maks. 2 desimal) untuk INA-CBG.
 */
export function normalIcd9cm(v: unknown): string | null {
  const s = String(v ?? "").trim().replace(",", ".").replace(/\s/g, "");
  const m = /^(\d{2})\.?(\d{0,3})$/.exec(s);
  if (!m) return null;
  return m[2] ? `${m[1]}.${m[2]}` : m[1];
}
export function validIcd9cm(v: unknown): boolean {
  return /^\d{2}(\.\d{1,3})?$/.test(String(v ?? "").trim());
}

// ---------------------------------------------------------------------------
// LOINC, SNOMED CT
// ---------------------------------------------------------------------------

/** Digit cek LOINC (algoritma Mod 10 / Luhn) untuk bagian sebelum tanda hubung. */
export function digitCekLoinc(angka: string): number {
  let jml = 0;
  for (let i = 0; i < angka.length; i++) {
    let d = Number(angka[angka.length - 1 - i]);
    if (i % 2 === 0) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    jml += d;
  }
  return (10 - (jml % 10)) % 10;
}
export function validLoinc(v: unknown): boolean {
  const m = /^(\d{1,7})-(\d)$/.exec(String(v ?? "").trim());
  return Boolean(m) && digitCekLoinc(m![1]) === Number(m![2]);
}

const VD = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6], [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1], [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4], [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const VP = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2], [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1], [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

/** SCTID valid: 6–18 digit, tanpa nol di depan, partisi 00/01/02/10/11/12, digit cek Verhoeff. */
export function validSnomed(v: unknown): boolean {
  const s = String(v ?? "").trim();
  if (!/^[1-9]\d{5,17}$/.test(s)) return false;
  if (!["00", "01", "02", "10", "11", "12"].includes(s.slice(-3, -1))) return false;
  let c = 0;
  const r = s.split("").reverse().map(Number);
  for (let i = 0; i < r.length; i++) c = VD[c][VP[i % 8][r[i]]];
  return c === 0;
}

// ---------------------------------------------------------------------------
// Obat & alat kesehatan
// ---------------------------------------------------------------------------

export type JenisKfa = "ZAT_AKTIF" | "PRODUK_VIRTUAL" | "PRODUK_AKTUAL" | "ALKES" | null;

/** Jenis kode KFA dari awalannya (null = bukan pola KFA). */
export function jenisKfa(v: unknown): JenisKfa {
  const s = String(v ?? "").trim();
  if (!/^\d{8}$/.test(s)) return null;
  if (s.startsWith("91")) return "ZAT_AKTIF";
  if (s.startsWith("92")) return "PRODUK_VIRTUAL";
  if (s.startsWith("93")) return "PRODUK_AKTUAL";
  if (s.startsWith("8")) return "ALKES";
  return null;
}
export function validKfa(v: unknown): boolean {
  return jenisKfa(v) !== null;
}

/** Kode ATC WHO, tingkat 1–5: "A", "A10", "A10B", "A10BA", "A10BA02". */
export function validAtc(v: unknown): boolean {
  return /^[A-Z](\d{2}([A-Z]([A-Z](\d{2})?)?)?)?$/.test(String(v ?? "").trim().toUpperCase());
}

/** Rute pemberian: kode rute WHO ATC/DDD (system http://www.whocc.no/atc di SATUSEHAT) + SNOMED CT. */
export const RUTE_PEMBERIAN = [
  { kode: "O", nama: "Oral (per oral)", snomed: "26643006" },
  { kode: "SL", nama: "Sublingual", snomed: "37839007" },
  { kode: "P", nama: "Parenteral (injeksi)", snomed: null },
  { kode: "P-IV", atc: "P", nama: "Intravena (IV)", snomed: "47625008" },
  { kode: "P-IM", atc: "P", nama: "Intramuskular (IM)", snomed: "78421000" },
  { kode: "P-SC", atc: "P", nama: "Subkutan (SC)", snomed: "34206005" },
  { kode: "P-IC", atc: "P", nama: "Intrakutan (IC)", snomed: "372464004" },
  { kode: "R", nama: "Rektal", snomed: "37161004" },
  { kode: "V", nama: "Vaginal", snomed: "16857009" },
  { kode: "N", nama: "Nasal", snomed: "46713006" },
  { kode: "Inhal", nama: "Inhalasi", snomed: "447694001" },
  { kode: "TD", nama: "Transdermal", snomed: "45890007" },
  { kode: "Topikal", atc: null, nama: "Topikal (kulit)", snomed: "6064005" },
  { kode: "Mata", atc: "Instill", nama: "Tetes/salep mata", snomed: "54485002" },
  { kode: "Telinga", atc: "Instill", nama: "Tetes telinga", snomed: "10547007" },
  { kode: "Implant", nama: "Implan", snomed: null },
] as const;

// ---------------------------------------------------------------------------
// Satuan — UCUM
// ---------------------------------------------------------------------------

/** Satuan umum lab/TTV: kode UCUM + label tampilan. */
export const SATUAN_UCUM: { ucum: string; label: string }[] = [
  { ucum: "mm[Hg]", label: "mmHg" }, { ucum: "/min", label: "x/menit" }, { ucum: "Cel", label: "°C" }, { ucum: "%", label: "%" },
  { ucum: "kg", label: "kg" }, { ucum: "g", label: "g" }, { ucum: "cm", label: "cm" }, { ucum: "kg/m2", label: "kg/m²" },
  { ucum: "mg/dL", label: "mg/dL" }, { ucum: "g/dL", label: "g/dL" }, { ucum: "mmol/L", label: "mmol/L" }, { ucum: "umol/L", label: "µmol/L" },
  { ucum: "mEq/L", label: "mEq/L" }, { ucum: "U/L", label: "U/L" }, { ucum: "[IU]/L", label: "IU/L" }, { ucum: "ng/mL", label: "ng/mL" },
  { ucum: "pg/mL", label: "pg/mL" }, { ucum: "ug/dL", label: "µg/dL" }, { ucum: "mg/L", label: "mg/L" }, { ucum: "g/L", label: "g/L" },
  { ucum: "10*3/uL", label: "10³/µL" }, { ucum: "10*6/uL", label: "10⁶/µL" }, { ucum: "/uL", label: "/µL" }, { ucum: "fL", label: "fL" },
  { ucum: "pg", label: "pg" }, { ucum: "mm/h", label: "mm/jam" }, { ucum: "s", label: "detik" }, { ucum: "min", label: "menit" },
  { ucum: "mL", label: "mL" }, { ucum: "L", label: "L" }, { ucum: "mL/min", label: "mL/menit" }, { ucum: "mL/min/{1.73_m2}", label: "mL/menit/1,73 m²" },
  { ucum: "mg", label: "mg" }, { ucum: "ug", label: "µg" }, { ucum: "[IU]", label: "IU" }, { ucum: "mL/h", label: "mL/jam" },
  { ucum: "[drp]/min", label: "tetes/menit" }, { ucum: "{score}", label: "skor" }, { ucum: "mosm/kg", label: "mOsm/kg" },
  { ucum: "[pH]", label: "pH" }, { ucum: "{ratio}", label: "rasio" }, { ucum: "{titer}", label: "titer" }, { ucum: "/[HPF]", label: "/LPB" },
  { ucum: "/[LPF]", label: "/LPK" }, { ucum: "kcal", label: "kkal" },
];

/** Ejaan lokal yang sering dipakai → kode UCUM. */
export const ALIAS_SATUAN: Record<string, string> = {
  mmhg: "mm[Hg]", "x/menit": "/min", "x/mnt": "/min", "kali/menit": "/min", "/menit": "/min", bpm: "/min", "/mnt": "/min",
  "°c": "Cel", c: "Cel", "derajat c": "Cel", celcius: "Cel", celsius: "Cel", "kg/m²": "kg/m2", "kg/m^2": "kg/m2",
  "µmol/l": "umol/L", "umol/l": "umol/L", "µg/dl": "ug/dL", "ug/dl": "ug/dL", "iu/l": "[IU]/L", "ui/l": "[IU]/L", iu: "[IU]",
  "10^3/ul": "10*3/uL", "10³/µl": "10*3/uL", "10^3/µl": "10*3/uL", "rb/ul": "10*3/uL", "ribu/ul": "10*3/uL", "ribu/µl": "10*3/uL", "x10^3/ul": "10*3/uL",
  "10^6/ul": "10*6/uL", "10⁶/µl": "10*6/uL", "10^6/µl": "10*6/uL", "jt/ul": "10*6/uL", "juta/ul": "10*6/uL", "juta/µl": "10*6/uL", "x10^6/ul": "10*6/uL",
  "/µl": "/uL", "/ul": "/uL", "mm/jam": "mm/h", "mm/1jam": "mm/h", detik: "s", dtk: "s", menit: "min", ml: "mL", cc: "mL", l: "L",
  "ml/menit": "mL/min", "ml/jam": "mL/h", "tts/menit": "[drp]/min", "tetes/menit": "[drp]/min", tpm: "[drp]/min", "meq/l": "mEq/L",
  "mosm/kg": "mosm/kg", kkal: "kcal", kcal: "kcal", "/lpb": "/[HPF]", "/lpk": "/[LPF]", ph: "[pH]",
};

/** Satuan bebas → kode UCUM (null bila tidak dikenali). */
export function keUcum(v: unknown): string | null {
  const s = String(v ?? "").trim().replace(/\s+/g, "");
  if (!s) return null;
  const tepat = SATUAN_UCUM.find((x) => x.ucum === s);
  if (tepat) return tepat.ucum;
  const k = s.toLowerCase();
  if (ALIAS_SATUAN[k]) return ALIAS_SATUAN[k];
  const lab = SATUAN_UCUM.find((x) => x.label.toLowerCase().replace(/\s+/g, "") === k || x.ucum.toLowerCase() === k);
  return lab?.ucum ?? null;
}

/** Label tampilan untuk kode UCUM ("mm[Hg]" → "mmHg"). */
export function labelSatuan(ucum: unknown): string {
  const s = String(ucum ?? "");
  return SATUAN_UCUM.find((x) => x.ucum === s)?.label ?? s;
}

// ---------------------------------------------------------------------------
// Golongan darah — ABO + Rhesus (SNOMED CT; LOINC 883-9 ABO, 10331-7 Rh, 882-1 panel)
// ---------------------------------------------------------------------------

export const GOLONGAN_DARAH = [
  { kode: "A", nama: "A", snomed: "112144000" },
  { kode: "B", nama: "B", snomed: "112149005" },
  { kode: "AB", nama: "AB", snomed: "165743006" },
  { kode: "O", nama: "O", snomed: "58460004" },
  { kode: "-", nama: "Tidak diketahui", snomed: null },
] as const;
export const RHESUS = [
  { kode: "+", nama: "Rh positif (+)", snomed: "165747007" },
  { kode: "-", nama: "Rh negatif (−)", snomed: "165746003" },
  { kode: "?", nama: "Rh tidak diketahui", snomed: null },
] as const;

/** "A+", "ab pos", "O RH-", "b" → { golongan_darah, rhesus }; tidak dikenali → null. */
export function parseGolonganDarah(v: unknown): { golongan_darah: "A" | "B" | "AB" | "O" | "-"; rhesus: "+" | "-" | "?" } | null {
  const s = String(v ?? "").toUpperCase().replace(/\s+/g, "").replace(/RH(ESUS)?/, "");
  if (!s || s === "-" || s === "?") return { golongan_darah: "-", rhesus: "?" };
  const m = /^(AB|A|B|O|0)(\+|-|−|POS(ITIF)?|NEG(ATIF)?)?$/.exec(s);
  if (!m) return null;
  const g = (m[1] === "0" ? "O" : m[1]) as "A" | "B" | "AB" | "O";
  const r = !m[2] ? "?" : m[2] === "+" || m[2].startsWith("POS") ? "+" : "-";
  return { golongan_darah: g, rhesus: r };
}

// ---------------------------------------------------------------------------
// Tanda-tanda vital: rentang, satuan UCUM, kode LOINC (profil vital signs FHIR/SATUSEHAT)
// ---------------------------------------------------------------------------

export type DefTtv = {
  label: string;
  loinc: string;
  ucum: string;
  satuan: string;
  /** Batas fisiologis yang mungkin — di luar ini = GALAT (salah ketik). */
  min: number;
  maks: number;
  /** Rentang normal dewasa — di luar ini = PERINGATAN. */
  normal?: [number, number];
  /** Jumlah desimal yang disimpan. */
  desimal: number;
};

export const TTV: Record<string, DefTtv> = {
  sistolik: { label: "Sistolik", loinc: "8480-6", ucum: "mm[Hg]", satuan: "mmHg", min: 40, maks: 300, normal: [90, 139], desimal: 0 },
  diastolik: { label: "Diastolik", loinc: "8462-4", ucum: "mm[Hg]", satuan: "mmHg", min: 20, maks: 200, normal: [60, 89], desimal: 0 },
  nadi: { label: "Nadi", loinc: "8867-4", ucum: "/min", satuan: "x/menit", min: 20, maks: 250, normal: [60, 100], desimal: 0 },
  respirasi: { label: "Respirasi", loinc: "9279-1", ucum: "/min", satuan: "x/menit", min: 4, maks: 80, normal: [12, 20], desimal: 0 },
  suhu: { label: "Suhu", loinc: "8310-5", ucum: "Cel", satuan: "°C", min: 30, maks: 45, normal: [36, 37.5], desimal: 1 },
  spo2: { label: "SpO₂", loinc: "59408-5", ucum: "%", satuan: "%", min: 50, maks: 100, normal: [95, 100], desimal: 0 },
  berat_badan: { label: "Berat badan", loinc: "29463-7", ucum: "kg", satuan: "kg", min: 0.3, maks: 400, desimal: 2 },
  tinggi_badan: { label: "Tinggi badan", loinc: "8302-2", ucum: "cm", satuan: "cm", min: 20, maks: 260, desimal: 1 },
  imt: { label: "IMT", loinc: "39156-5", ucum: "kg/m2", satuan: "kg/m²", min: 5, maks: 100, normal: [18.5, 24.9], desimal: 1 },
  skala_nyeri: { label: "Skala nyeri", loinc: "72514-3", ucum: "{score}", satuan: "0–10", min: 0, maks: 10, desimal: 0 },
  lingkar_kepala: { label: "Lingkar kepala", loinc: "9843-4", ucum: "cm", satuan: "cm", min: 20, maks: 70, desimal: 1 },
};

/**
 * Periksa sekumpulan TTV.
 *  - galat     : di luar batas fisiologis / diastolik ≥ sistolik (harus diperbaiki)
 *  - peringatan: di luar rentang normal dewasa (boleh disimpan — untuk kewaspadaan klinis)
 */
export function cekTtv(data: Record<string, unknown>, opsi: { dewasa?: boolean } = {}): { galat: Record<string, string>; peringatan: Record<string, string> } {
  const galat: Record<string, string> = {};
  const peringatan: Record<string, string> = {};
  const dewasa = opsi.dewasa ?? true;
  for (const [k, def] of Object.entries(TTV)) {
    const raw = data[k];
    if (raw === null || raw === undefined || raw === "") continue;
    const n = typeof raw === "number" ? raw : Number(String(raw).replace(",", "."));
    if (!Number.isFinite(n)) {
      galat[k] = `${def.label} harus angka`;
      continue;
    }
    if (n < def.min || n > def.maks) {
      galat[k] = `${def.label} di luar batas wajar (${def.min}–${def.maks} ${def.satuan})`;
      continue;
    }
    if (def.desimal === 0 && !Number.isInteger(n)) {
      galat[k] = `${def.label} harus bilangan bulat`;
      continue;
    }
    if (dewasa && def.normal && (n < def.normal[0] || n > def.normal[1])) {
      peringatan[k] = `${def.label} ${n} ${def.satuan} di luar rentang normal dewasa (${def.normal[0]}–${def.normal[1]})`;
    }
  }
  const s = Number(data.sistolik);
  const d = Number(data.diastolik);
  if (data.sistolik != null && data.diastolik != null && data.sistolik !== "" && data.diastolik !== "" && Number.isFinite(s) && Number.isFinite(d) && d >= s) {
    galat.diastolik = "Diastolik harus lebih kecil dari sistolik";
  }
  return { galat, peringatan };
}

/** Bulatkan nilai TTV sesuai presisi standarnya. */
export function bulatTtv(kunci: string, n: number): number {
  const def = TTV[kunci];
  if (!def || !Number.isFinite(n)) return n;
  const f = 10 ** def.desimal;
  return Math.round(n * f) / f;
}
