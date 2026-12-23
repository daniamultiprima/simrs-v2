/**
 * CETAK BERBAHASA INGGRIS (N3-18) — data & format bersama dokumen bahasa Inggris untuk pasien WNA.
 *  - nama Inggris ICD-10/ICD-9-CM: GET /cetak-inggris/icd (icd10.nama_en / icd9cm.nama_en)
 *  - format tanggal en-GB ("17 November 2026") — tanpa bergeser zona (lib/format#parseDate)
 *  - padanan Inggris kode referensi yang dipakai di resume & surat sehat
 */
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { parseDate } from "@/lib/format";

export type IcdInggris = { icd10: Record<string, string | null>; icd9: Record<string, string | null> };

/** Nama Inggris untuk daftar kode ICD (kode unik; tidak dipanggil bila kosong). */
export function useIcdInggris(icd10: string[], icd9: string[]) {
  const a = [...new Set(icd10.filter(Boolean).map((k) => k.toUpperCase()))].sort();
  const b = [...new Set(icd9.filter(Boolean).map((k) => k.toUpperCase()))].sort();
  return useQuery({
    queryKey: ["cetak-inggris", "icd", a.join(","), b.join(",")],
    queryFn: () => api.get<IcdInggris>("/cetak-inggris/icd", { icd10: a.join(",") || undefined, icd9: b.join(",") || undefined }),
    enabled: a.length + b.length > 0 && a.length + b.length <= 100,
    staleTime: 10 * 60_000,
  });
}

const fTanggal = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" });
const fTanggalJam = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

/** "17 November 2026" */
export function tanggalEn(v?: string | Date | null, fallback = "-") {
  const d = parseDate(v ?? null);
  return d && !Number.isNaN(d.getTime()) ? fTanggal.format(d) : fallback;
}
/** "17 Nov 2026, 14:05" */
export function tanggalJamEn(v?: string | Date | null, fallback = "-") {
  const d = parseDate(v ?? null);
  return d && !Number.isNaN(d.getTime()) ? fTanggalJam.format(d) : fallback;
}

/** Umur dalam bahasa Inggris dari tanggal lahir, mis. "34 years 5 months", "8 months 3 days". */
export function umurEn(tanggalLahir?: string | null, pada: Date = new Date()) {
  const lahir = parseDate(tanggalLahir ?? null);
  if (!lahir) return "-";
  let th = pada.getFullYear() - lahir.getFullYear();
  let bl = pada.getMonth() - lahir.getMonth();
  let hr = pada.getDate() - lahir.getDate();
  if (hr < 0) {
    bl -= 1;
    hr += new Date(pada.getFullYear(), pada.getMonth(), 0).getDate();
  }
  if (bl < 0) {
    th -= 1;
    bl += 12;
  }
  const s = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  if (th > 0) return `${s(th, "year")}${bl ? ` ${s(bl, "month")}` : ""}`;
  if (bl > 0) return `${s(bl, "month")}${hr ? ` ${s(hr, "day")}` : ""}`;
  return s(hr, "day");
}

export const jenisKelaminEn = (jk?: string | null) => (jk === "L" ? "Male" : jk === "P" ? "Female" : "-");

export const JENIS_KUNJUNGAN_EN: Record<string, string> = { RJ: "Outpatient", IGD: "Emergency", RI: "Inpatient" };

/** Cara pulang (referensi CARA_PULANG). */
export const CARA_PULANG_EN: Record<string, string> = {
  ATAS_PERSETUJUAN: "Discharged on medical advice",
  APS: "Discharged at own request (against medical advice)",
  DIRUJUK: "Referred to another hospital",
  DIRAWAT: "Admitted as inpatient",
  MENINGGAL: "Deceased",
  MELARIKAN_DIRI: "Absconded",
  KONTROL: "Follow-up visit scheduled",
};
/** Keadaan pulang (referensi KEADAAN_PULANG). */
export const KEADAAN_PULANG_EN: Record<string, string> = {
  SEMBUH: "Recovered",
  MEMBAIK: "Improved",
  BELUM_SEMBUH: "Not yet recovered",
  MENINGGAL_KURANG_48: "Died < 48 hours after admission",
  MENINGGAL_LEBIH_48: "Died ≥ 48 hours after admission",
};
/** Tipe diagnosis (diagnosa.tipe). */
export const TIPE_DIAGNOSIS_EN: Record<string, string> = { PRIMER: "Principal diagnosis", SEKUNDER: "Secondary diagnosis", KOMPLIKASI: "Complication", PENYEBAB_LUAR: "External cause" };

/** Bagian ringkasan perawatan resume medis (form RESUME_MEDIS) — kunci → judul Inggris. */
export const BAGIAN_RESUME_EN: [string, string][] = [
  ["indikasi_rawat", "Reason for visit / indication for admission"],
  ["ringkasan_riwayat", "Summary of history & physical examination"],
  ["perjalanan_penyakit", "Clinical course"],
  ["kondisi_pulang", "Condition at discharge"],
  ["instruksi_pulang", "Follow-up instructions & discharge education"],
  ["tanggal_kontrol", "Follow-up date"],
];

/** Isian surat keterangan sehat (KET_SEHAT, modules/surat/surat.catalog.js). */
export const KESIMPULAN_SEHAT_EN: Record<string, string> = { Sehat: "PHYSICALLY FIT (HEALTHY)", "Tidak sehat": "NOT PHYSICALLY FIT" };
export const BUTA_WARNA_EN: Record<string, string> = { Tidak: "None (normal colour vision)", Parsial: "Partial colour blindness", Total: "Total colour blindness" };
export const GOLONGAN_DARAH_EN: Record<string, string> = { A: "A", B: "B", AB: "AB", O: "O", "Tidak diperiksa": "Not tested" };
