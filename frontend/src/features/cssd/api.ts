/**
 * API CSSD — /api/v1/cssd (Instalasi Sterilisasi Sentral).
 * Satu "paket" = satu kemasan set dalam satu siklus pemrosesan ulang.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

export type Metode = "UAP" | "PLASMA" | "EO" | "PANAS_KERING";
export type StatusPaket = "DITERIMA" | "DICUCI" | "DIKEMAS" | "STERILISASI" | "STERIL" | "DIDISTRIBUSIKAN" | "RECALL" | "DITARIK" | "PROSES_ULANG";
export type StatusLoad = "PROSES" | "DIRILIS" | "GAGAL" | "RECALL";
export type Hasil = "LULUS" | "GAGAL";

export type SetInstrumen = { id: number; kode: string; nama: string; kategori: string; unit_pemilik_id: number | null; unit_pemilik_nama?: string | null; metode_default: Metode; kemasan_default: string | null; catatan: string | null; aktif: number | boolean; jumlah_jenis_item?: number };
export type SetItem = { id?: number; nama_item: string; jumlah: number; keterangan: string | null };
export type MesinSteril = { id: number; kode: string; nama: string; metode: Metode; pra_vakum: number | boolean; merk: string | null; no_seri: string | null; alat_id: number | null; alat_kode?: string | null; status: "SIAP" | "DIPAKAI" | "PERAWATAN" | "RUSAK"; aktif: number | boolean };
export type Kemasan = { kode: string; nama: string; masa_hari: number; aktif: number | boolean };
export type Paket = {
  id: number;
  no_paket: string;
  set_id: number;
  set_kode: string;
  set_nama: string;
  metode_default: Metode;
  unit_asal_nama: string | null;
  status: StatusPaket;
  metode_cuci: string | null;
  kemasan: string | null;
  kemasan_nama: string | null;
  load_id: number | null;
  no_load: string | null;
  load_status: StatusLoad | null;
  indikator_biologis: string | null;
  tgl_steril: string | null;
  kedaluwarsa: string | null;
  status_masa: "KEDALUWARSA" | "SEGERA" | "AMAN" | null;
  no_distribusi: string | null;
  distribusi_unit_nama: string | null;
  created_at: string;
  riwayat?: { id: number; waktu: string; status: string; keterangan: string | null; pengguna_nama: string | null }[];
  isi?: SetItem[];
};
export type Load = {
  id: number;
  no_load: string;
  mesin_id: number;
  mesin_kode: string;
  mesin_nama: string;
  tanggal: string;
  siklus_ke: number;
  metode: Metode;
  status: StatusLoad;
  mulai_at: string;
  selesai_at: string | null;
  /** Detik sejak mulai menurut jam server (hanya load PROSES) — dasar sisa waktu siklus. */
  berjalan_detik?: number | null;
  suhu_c: string | number | null;
  tekanan_kpa: string | number | null;
  durasi_menit: number | null;
  ik_eksternal: Hasil | null;
  ik_internal: Hasil | null;
  indikator_biologis: Hasil | "TIDAK_DIUJI" | null;
  operator_nama: string | null;
  catatan: string | null;
  jumlah_paket?: number;
  paket?: Paket[];
  recall?: { id: number; no_recall: string; status: string } | null;
};
export type Ringkasan = {
  per_status: Partial<Record<StatusPaket, number>>;
  load_menunggu_ib: number;
  kedaluwarsa_gudang: number;
  segera_kedaluwarsa: number;
  recall_terbuka: number;
  mesin: { id: number; kode: string; nama: string; metode: Metode; status: string; bowie_dick: Hasil | null; wajib_bowie_dick: boolean }[];
};
export type Distribusi = { id: number; no_distribusi: string; unit_id: number; unit_nama: string; waktu: string; penerima_nama: string | null; petugas_nama: string | null; catatan: string | null; jumlah?: number; paket?: Paket[] };
export type Recall = { id: number; no_recall: string; load_id: number; no_load: string; alasan: string; status: "TERBUKA" | "SELESAI"; tindak_lanjut: string | null; created_at: string; selesai_at: string | null; jumlah?: number; belum?: number; item?: RecallItem[] };
export type RecallItem = { id: number; paket_id: number; no_paket: string; set_nama: string; lokasi: "GUDANG_CSSD" | "UNIT"; unit_nama: string | null; no_distribusi: string | null; status_kembali: "BELUM" | "DIKEMBALIKAN" | "SUDAH_DIPAKAI"; catatan: string | null };
export type LaporanCssd = {
  per_unit: { id: number; nama: string; diterima: number; didistribusikan: number }[];
  load: { total: number; dirilis: number; gagal: number; recall: number; ik_gagal: number; ib_gagal: number; ib_diuji: number };
  bowie_dick: { total: number; gagal: number };
  kedaluwarsa: { id: number; no_paket: string; status: string; kedaluwarsa: string; set_nama: string; unit_nama: string | null }[];
};

export const LABEL_METODE: Record<Metode, string> = { UAP: "Uap (autoclave)", PLASMA: "Plasma H₂O₂", EO: "Etilen oksida", PANAS_KERING: "Panas kering" };
export const STATUS_PAKET: Record<StatusPaket, { label: string; tone: Tone }> = {
  DITERIMA: { label: "Diterima (kotor)", tone: "warning" },
  DICUCI: { label: "Sudah dicuci", tone: "info" },
  DIKEMAS: { label: "Dikemas", tone: "primary" },
  STERILISASI: { label: "Sterilisasi", tone: "accent" },
  STERIL: { label: "Steril (gudang)", tone: "success" },
  DIDISTRIBUSIKAN: { label: "Didistribusikan", tone: "neutral" },
  RECALL: { label: "Ditarik (recall)", tone: "danger" },
  DITARIK: { label: "Selesai ditarik", tone: "neutral" },
  PROSES_ULANG: { label: "Proses ulang", tone: "neutral" },
};
export const STATUS_LOAD: Record<StatusLoad, { label: string; tone: Tone }> = {
  PROSES: { label: "Berjalan", tone: "info" },
  DIRILIS: { label: "Dirilis", tone: "success" },
  GAGAL: { label: "Gagal", tone: "danger" },
  RECALL: { label: "Recall", tone: "danger" },
};
export const HASIL_TONE: Record<string, Tone> = { LULUS: "success", GAGAL: "danger", TIDAK_DIUJI: "neutral" };

export const cssdKeys = { all: ["cssd"] as const };
const opsi = { placeholderData: keepPreviousData };

export const useRingkasanCssd = () => useQuery({ queryKey: ["cssd", "ringkasan"], queryFn: () => api.get<Ringkasan>("/cssd/ringkasan"), refetchInterval: 60_000 });
export const usePaketList = (p: { status?: string; set_id?: number | string; q?: string; load_id?: number }) =>
  useQuery({ queryKey: ["cssd", "paket", p], queryFn: ({ signal }) => api.get<Paket[]>("/cssd/paket", { status: p.status || undefined, set_id: p.set_id || undefined, q: p.q || undefined, load_id: p.load_id }, signal), ...opsi });
export const usePaket = (id: number | null) => useQuery({ queryKey: ["cssd", "paket-detail", id], queryFn: () => api.get<Paket>(`/cssd/paket/${id}`), enabled: Boolean(id) });
export const useLoadList = (p: { dari: string; sampai: string }) => useQuery({ queryKey: ["cssd", "load", p], queryFn: ({ signal }) => api.get<Load[]>("/cssd/load", p, signal), ...opsi });
export const useLoad = (id: number | null) => useQuery({ queryKey: ["cssd", "load-detail", id], queryFn: () => api.get<Load>(`/cssd/load/${id}`), enabled: Boolean(id) });
export const useKemasan = () => useQuery({ queryKey: ["cssd", "kemasan"], queryFn: () => api.get<Kemasan[]>("/cssd/kemasan"), staleTime: 5 * 60_000 });
export const useRecallList = () => useQuery({ queryKey: ["cssd", "recall"], queryFn: () => api.get<Recall[]>("/cssd/recall") });
export const useRecall = (id: number | null) => useQuery({ queryKey: ["cssd", "recall-detail", id], queryFn: () => api.get<Recall>(`/cssd/recall/${id}`), enabled: Boolean(id) });

/** Mutasi generik CSSD — menyegarkan semua cache CSSD. */
export function useCssdAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "patch" | "put" | "delete"; path: string; body?: unknown }) =>
      method === "delete" ? api.delete<unknown>(path, body) : api[method]<unknown>(path, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: cssdKeys.all }),
  });
}

/** Buka halaman cetak di tab baru. */
export const bukaCetak = (url: string) => window.open(url, "_blank", "noopener");
