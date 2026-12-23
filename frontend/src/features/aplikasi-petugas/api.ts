"use client";

/**
 * APLIKASI PETUGAS (N2-30) — hook data /api/v1/aplikasi-petugas.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type Tugas = {
  cppt_verifikasi_saya: number;
  cppt_belum_verifikasi: number;
  konsul_untuk_saya: number;
  konsul_menunggu: number;
  kritis_belum_konfirmasi: number;
  tte_menunggu: number;
  emar_terlambat: number;
  rrt_aktif: number;
  order_proses: number;
};

export type PasienSaya = {
  kunjungan_id: number;
  no_registrasi: string;
  jenis: "RI" | "RJ" | "IGD";
  status: string;
  waktu_daftar: string;
  unit_id: number;
  unit_nama: string;
  no_rm: string | null;
  pasien_nama: string;
  jenis_kelamin: "L" | "P" | null;
  tanggal_lahir: string | null;
  dokter_id: number | null;
  dpjp_nama: string | null;
  kamar: string | null;
  bed: string | null;
  diagnosa: string | null;
  hubungan: ("DPJP" | "KONSULEN" | "PENUGASAN")[];
  peran_penugasan: string[];
  tugas: Tugas;
  tugas_total: number;
  rahasia: boolean;
};

export type RingkasanTugas = {
  pasien: number;
  cppt_verifikasi_saya: number;
  konsul_untuk_saya: number;
  kritis_belum_konfirmasi: number;
  tte_menunggu: number;
  emar_terlambat: number;
  rrt_aktif: number;
};

export type DaftarPasienSaya = { rows: PasienSaya[]; ringkasan: RingkasanTugas; terpotong: boolean; tanpa_nakes: boolean };
export type Penugasan = { id: number; kunjungan_id: number; peran: string; catatan: string | null; created_at: string };
export type HasilCari = { kunjungan_id: number; no_registrasi: string; jenis: string; unit_nama: string; no_rm: string; pasien_nama: string; kamar: string | null; bed: string | null; sudah: number };

export const PERAN_PENUGASAN = [
  { value: "PPJA", label: "Perawat penanggung jawab (PPJA)" },
  { value: "PERAWAT", label: "Perawat pelaksana" },
  { value: "BIDAN", label: "Bidan" },
  { value: "DOKTER_JAGA", label: "Dokter jaga" },
  { value: "DPJP_TAMBAHAN", label: "DPJP tambahan / rawat bersama" },
  { value: "LAINNYA", label: "Lainnya" },
];
export const labelPeran = (v: string) => PERAN_PENUGASAN.find((p) => p.value === v)?.label ?? v;

export const LABEL_HUBUNGAN: Record<string, string> = { DPJP: "DPJP", KONSULEN: "Konsulen", PENUGASAN: "Ditugaskan" };

const KEY = ["aplikasi-petugas"] as const;

export function usePasienSaya(f: { jenis: string; hubungan: string; tugas: string }) {
  return useQuery({
    queryKey: [...KEY, "pasien-saya", f],
    queryFn: () => api.get<DaftarPasienSaya>("/aplikasi-petugas/pasien-saya", { jenis: f.jenis || undefined, hubungan: f.hubungan || undefined, tugas: f.tugas === "1" ? 1 : undefined }),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
}

export function usePenugasanSaya() {
  return useQuery({ queryKey: [...KEY, "penugasan"], queryFn: () => api.get<Penugasan[]>("/aplikasi-petugas/pasien-saya/penugasan") });
}

export function useCariKunjungan(q: string) {
  return useQuery({
    queryKey: [...KEY, "cari", q],
    queryFn: () => api.get<HasilCari[]>("/aplikasi-petugas/pasien-saya/cari", { q }),
    enabled: q.trim().length >= 2,
  });
}

export function useTambahPenugasan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: { kunjungan_id: number; peran: string; catatan?: string | null }) => api.post<{ id: number }>("/aplikasi-petugas/pasien-saya/penugasan", b),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useLepasPenugasan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.delete(`/aplikasi-petugas/pasien-saya/penugasan/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

// ---- Push ----------------------------------------------------------------------------------
export type Perangkat = {
  id: number;
  perangkat: string | null;
  layanan: string | null;
  endpoint_hash: string;
  created_at: string;
  updated_at: string;
  terakhir_kirim_at: string | null;
  terakhir_status: number | null;
  gagal_beruntun: number;
};
export type PreferensiPush = { jenis: { kode: string; label: string; aktif: boolean; wajib: boolean }[] };
export type StatusPushAdmin = {
  aktif: boolean;
  siap: boolean;
  alasan: string | null;
  mode: "DEV" | "PROD";
  subject: string | null;
  public_key: string | null;
  kunci_privat_terisi: boolean;
  langganan: number;
  pengguna_berlangganan: number;
  peristiwa_24j: number;
  terkirim_24j: number;
};

export function usePerangkatSaya(enabled: boolean) {
  return useQuery({ queryKey: [...KEY, "perangkat"], queryFn: () => api.get<Perangkat[]>("/aplikasi-petugas/push/langganan"), enabled });
}

export function usePreferensiPush(enabled: boolean) {
  return useQuery({ queryKey: [...KEY, "preferensi"], queryFn: () => api.get<PreferensiPush>("/aplikasi-petugas/push/preferensi"), enabled });
}

export function useSimpanPreferensi() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (nonaktif: string[]) => api.put<PreferensiPush>("/aplikasi-petugas/push/preferensi", { nonaktif }),
    onSuccess: (d) => qc.setQueryData([...KEY, "preferensi"], d),
  });
}

export function useCabutPerangkat() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.delete(`/aplikasi-petugas/push/langganan/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: [...KEY, "perangkat"] }),
  });
}

export function useUjiPush() {
  return useMutation({ mutationFn: () => api.post<{ perangkat: number; terkirim: number }>("/aplikasi-petugas/push/uji") });
}

export function useStatusPushAdmin(enabled: boolean) {
  return useQuery({ queryKey: [...KEY, "status-admin"], queryFn: () => api.get<StatusPushAdmin>("/aplikasi-petugas/push/status"), enabled });
}

export function useBangkitkanVapid() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: { ganti: boolean; subject?: string }) => api.post<{ public_key: string; langganan_dihapus: number; dirotasi: boolean }>("/aplikasi-petugas/push/vapid", b),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}
