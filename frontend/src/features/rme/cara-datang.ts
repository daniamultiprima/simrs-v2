/**
 * CARA DATANG IGD (triase) — kode referensi CARA_DATANG_IGD (migrasi 815) + mobilisasi saat tiba.
 *
 *  - cara_datang      : DATANG_SENDIRI · DIANTAR_KELUARGA · AMBULANS_RS · AMBULANS_LUAR (118/PSC) ·
 *                       RUJUKAN_FASKES · POLISI · LAINNYA (keterangan wajib → data.cara_datang_lainnya)
 *  - data.mobilisasi  : cara pasien masuk ruang (dulu tercampur di "cara datang").
 * Label diambil dari server (`cara_datang_nama`, termasuk kode lama yang sudah dinonaktifkan).
 */
import type { Triase } from "./types";

export const CARA_DATANG_LAINNYA = "LAINNYA";

export const MOBILISASI = [
  { value: "JALAN_KAKI", label: "Jalan kaki" },
  { value: "KURSI_RODA", label: "Kursi roda" },
  { value: "BRANKAR", label: "Brankar" },
  { value: "DIGENDONG", label: "Digendong" },
];

export const labelMobilisasi = (v: unknown) => MOBILISASI.find((m) => m.value === v)?.label ?? String(v ?? "");

/** "Rujukan faskes (FKTP / RS lain)" · "Lainnya — dibawa warga" · fallback kode apa adanya. */
export function labelCaraDatang(t: Pick<Triase, "cara_datang" | "cara_datang_nama" | "data">, opsi?: { value: string; label: string }[]): string {
  if (!t.cara_datang) return "-";
  const nama = t.cara_datang_nama ?? opsi?.find((o) => o.value === t.cara_datang)?.label ?? t.cara_datang;
  const lain = typeof t.data?.cara_datang_lainnya === "string" ? t.data.cara_datang_lainnya.trim() : "";
  return lain ? `${nama} — ${lain}` : nama;
}
