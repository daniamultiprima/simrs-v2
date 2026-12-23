/**
 * API AMBULANS — /api/v1/ambulans (armada, kru, tarif, order perjalanan).
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

export type JenisArmada = "TRANSPORT" | "GAWAT_DARURAT" | "JENAZAH";
export type JenisOrder = "RUJUKAN" | "JEMPUT" | "ANTAR_PULANG" | "JENAZAH" | "LAINNYA";
export type StatusOrder = "MENUNGGU" | "DITUGASKAN" | "BERANGKAT" | "TIBA" | "SELESAI" | "BATAL";

export type Armada = { id: number; kode: string; no_polisi: string; nama: string; jenis: JenisArmada; merk: string | null; tahun: number | null; alat_id: number | null; alat_kode?: string | null; status: "SIAP" | "BERTUGAS" | "PERAWATAN"; km_terakhir: number; catatan: string | null; aktif: number | boolean; order_aktif?: string | null };
export type Kru = { id: number; nama: string; peran: "SOPIR" | "PERAWAT" | "BIDAN" | "DOKTER" | "LAINNYA"; nakes_id: number | null; nakes_nama?: string | null; pegawai_id: number | null; no_hp: string | null; no_sim: string | null; sim_berlaku: string | null; aktif: number | boolean };
export type Tarif = { id: number; kode: string; nama: string; metode: "FLAT" | "PER_KM"; layanan_id: number | null; layanan_nama?: string | null; tarif_dasar: string | number; tarif_per_km: string | number; km_termasuk: string | number; aktif: number | boolean };
export type Order = {
  id: number;
  no_order: string;
  jenis: JenisOrder;
  prioritas: "BIASA" | "GAWAT_DARURAT";
  pasien_id: number | null;
  no_rm: string | null;
  pasien_nama: string | null;
  jenis_kelamin: "L" | "P" | null;
  tanggal_lahir: string | null;
  kunjungan_id: number | null;
  no_registrasi: string | null;
  nama_penumpang: string | null;
  no_hp: string | null;
  alamat_jemput: string;
  alamat_tujuan: string;
  tujuan_faskes: string | null;
  jarak_km: string | number | null;
  waktu_diminta: string;
  pemohon_unit_nama: string | null;
  pemohon_nama: string | null;
  catatan: string | null;
  status: StatusOrder;
  armada_id: number | null;
  armada_kode: string | null;
  no_polisi: string | null;
  armada_nama: string | null;
  armada_jenis: JenisArmada | null;
  tarif_id: number | null;
  tarif_nama: string | null;
  ditugaskan_at: string | null;
  berangkat_at: string | null;
  tiba_at: string | null;
  kembali_at: string | null;
  km_awal: number | null;
  km_akhir: number | null;
  bbm_liter: string | number | null;
  bbm_biaya: string | number | null;
  km_tagih: string | number | null;
  total_tarif: string | number | null;
  ditagihkan: number;
  alasan_batal: string | null;
  dibuat_oleh: string | null;
  kru?: { kru_id: number; nama: string; peran: Kru["peran"]; no_hp: string | null; no_sim: string | null; nakes_nama: string | null }[];
};
export type LaporanAmbulans = {
  per_armada: { id: number; kode: string; no_polisi: string; nama: string; jenis: JenisArmada; perjalanan: number; km_tempuh: number; bbm_liter: number; bbm_biaya: number; pendapatan: number; menit_bertugas: number }[];
  per_jenis: { jenis: JenisOrder; jumlah: number; selesai: number; batal: number; respon_gd_menit: number | null }[];
  total: { order_total: number; selesai: number; batal: number; rata_respon_menit: number | null };
};

export const LABEL_JENIS_ORDER: Record<JenisOrder, string> = { RUJUKAN: "Rujukan ke faskes lain", JEMPUT: "Jemput pasien", ANTAR_PULANG: "Antar pulang", JENAZAH: "Jenazah", LAINNYA: "Lainnya" };
export const LABEL_JENIS_ARMADA: Record<JenisArmada, string> = { TRANSPORT: "Ambulans transport", GAWAT_DARURAT: "Ambulans gawat darurat", JENAZAH: "Mobil jenazah" };
export const STATUS_ORDER: Record<StatusOrder, { label: string; tone: Tone }> = {
  MENUNGGU: { label: "Menunggu", tone: "warning" },
  DITUGASKAN: { label: "Ditugaskan", tone: "primary" },
  BERANGKAT: { label: "Berangkat", tone: "info" },
  TIBA: { label: "Tiba di tujuan", tone: "accent" },
  SELESAI: { label: "Selesai", tone: "success" },
  BATAL: { label: "Batal", tone: "danger" },
};
export const STATUS_ARMADA: Record<Armada["status"], { label: string; tone: Tone }> = {
  SIAP: { label: "Siap", tone: "success" },
  BERTUGAS: { label: "Bertugas", tone: "info" },
  PERAWATAN: { label: "Perawatan", tone: "warning" },
};

export const useOrderList = (p: { dari: string; sampai: string; status?: string; q?: string }) =>
  useQuery({ queryKey: ["ambulans", "order", p], queryFn: ({ signal }) => api.get<Order[]>("/ambulans/order", { ...p, status: p.status || undefined, q: p.q || undefined }, signal), placeholderData: keepPreviousData, refetchInterval: 30_000 });
export const useOrder = (id: number | null) => useQuery({ queryKey: ["ambulans", "order-detail", id], queryFn: () => api.get<Order>(`/ambulans/order/${id}`), enabled: Boolean(id) });
export const usePapan = () => useQuery({ queryKey: ["ambulans", "papan"], queryFn: () => api.get<{ armada: Armada[] }>("/ambulans/papan"), refetchInterval: 30_000 });

export function useAmbulansAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "patch" | "delete"; path: string; body?: unknown }) =>
      method === "delete" ? api.delete<unknown>(path, body) : api[method]<unknown>(path, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["ambulans"] }),
  });
}
