/**
 * Palet & label status bed — dipakai bersama Bed Board, pemilih bed dialog admisi/pindah, dan
 * Manajemen Bed agar warna satu status selalu sama di semua layar.
 */
import type { KategoriBed } from "./api";

export const KATEGORI_BED: Record<KategoriBed, { label: string; dot: string; chip: string; tile: string }> = {
  siap: {
    label: "Siap",
    dot: "bg-success",
    chip: "border-success/50 bg-success-soft text-success hover:border-success",
    tile: "border-success/40 bg-success-soft/60",
  },
  terisi: {
    label: "Terisi",
    dot: "bg-primary-600",
    chip: "border-primary-200 bg-primary-soft text-primary-700 dark:text-primary-300",
    tile: "border-primary-200 bg-surface dark:border-primary-800",
  },
  kotor: {
    label: "Kotor",
    dot: "bg-warning",
    chip: "border-warning/40 bg-warning-soft text-warning",
    tile: "border-warning/40 bg-warning-soft/60",
  },
  dibersihkan: {
    label: "Dibersihkan",
    dot: "bg-info",
    chip: "border-info/40 bg-info-soft text-info",
    tile: "border-info/40 bg-info-soft/60",
  },
  dipesan: {
    label: "Dipesan",
    dot: "bg-violet-500",
    chip: "border-violet-300 bg-violet-50 text-violet-700 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-300",
    tile: "border-violet-300 bg-violet-50/70 dark:border-violet-800 dark:bg-violet-950/30",
  },
  rusak: {
    label: "Rusak",
    dot: "bg-slate-400",
    chip: "border-border bg-surface-2 text-subtle",
    tile: "border-border bg-surface-2",
  },
};

export const URUT_KATEGORI: KategoriBed[] = ["siap", "terisi", "kotor", "dibersihkan", "dipesan", "rusak"];

/** Kategori tampilan dari status bed + status kebersihan (bed board belum mengirim `kategori`). */
export function kategoriDari(status: string, kebersihan?: string | null, terisi?: boolean): KategoriBed {
  if (terisi || status === "TERISI") return "terisi";
  if (status === "KOSONG") return "siap";
  if (status === "DIPESAN") return "dipesan";
  if (status === "RUSAK") return "rusak";
  return kebersihan === "PROSES" ? "dibersihkan" : "kotor";
}

/** "4 mnt" / "40 dtk" — sisa waktu tahanan bed. */
export function sisaTahan(detik: number) {
  return detik >= 60 ? `${Math.ceil(detik / 60)} mnt` : `${Math.max(0, detik)} dtk`;
}
