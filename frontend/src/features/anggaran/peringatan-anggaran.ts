/**
 * Tampilkan peringatan anggaran yang dikembalikan backend setelah pencatatan pengeluaran
 * (kas keluar, utang manual, persetujuan jurnal manual) — field `peringatan_anggaran`.
 * Mode BLOKIR ditolak server (422 ANGGARAN_TERLAMPAUI) dan tampil lewat toastGagal biasa.
 */
import { toast } from "sonner";
import type { PeringatanAnggaran } from "./api";

export function tampilkanPeringatanAnggaran(res: unknown) {
  const list = (res as { peringatan_anggaran?: PeringatanAnggaran[] } | null)?.peringatan_anggaran;
  if (!Array.isArray(list) || !list.length) return;
  const berat = list.some((p) => p.status === "MELAMPAUI" || p.status === "MELAMPAUI_AMBANG");
  const judul = berat ? "Melampaui anggaran" : list.every((p) => p.status === "TIDAK_DIANGGARKAN") ? "Tidak dianggarkan" : "Serapan anggaran mendekati batas";
  (berat ? toast.warning : toast.info)(judul, { description: list.map((p) => p.pesan).join(" · "), duration: 10_000 });
}
