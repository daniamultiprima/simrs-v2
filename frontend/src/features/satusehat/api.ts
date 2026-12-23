/**
 * Hook data modul SATUSEHAT & SIRANAP (React Query).
 */
"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type Fase =
  | "ENCOUNTER" | "INTI" | "LAB" | "RADIOLOGI" | "OBAT" | "KLINIS" | "KLINIS_LANJUT" | "TINDAK_LANJUT" | "ALERGI" | "RESUME"
  // Use case program paket B2
  | "SMPK" | "KIA" | "KIA_LANJUT" | "KELAHIRAN" | "GIGI" | "MCU" | "PROGRAM" | "REGISTRI";
export type StatusAntrian = "PENDING" | "PROSES" | "TERKIRIM" | "GAGAL" | "DILEWATI";

export const FASE_LABEL: Record<Fase, string> = {
  ENCOUNTER: "Status kunjungan (Encounter datang / dilayani / batal)",
  INTI: "Kunjungan (Encounter, diagnosis, TTV, prosedur)",
  LAB: "Laboratorium",
  RADIOLOGI: "Radiologi",
  OBAT: "Obat (resep & penyerahan)",
  KLINIS: "Klinis berkode (keluhan, triase, prognosis, rencana rawat, edukasi, pengkajian resep, diet)",
  KLINIS_LANJUT: "Klinis lanjutan RI (riwayat keluarga, riwayat & pemberian obat, pemeriksaan fisik, tujuan, risiko, rencana pulang)",
  TINDAK_LANJUT: "Tindak lanjut (rawat inap, SPRI, kontrol, rujukan)",
  ALERGI: "Alergi",
  RESUME: "Resume medis",
  SMPK: "Sertifikat medis penyebab kematian (SMPK)",
  KIA: "Persalinan (INC), neonatus & SHK",
  KIA_LANJUT: "ANC, nifas (KF1–KF4) & bayi baru lahir (sampel SHK, vit K1, KN)",
  KELAHIRAN: "Data kelahiran → akta (SIAK)",
  GIGI: "Gigi (odontogram)",
  MCU: "Medical check up",
  PROGRAM: "Program TB / HIV (SITB, SIHA)",
  REGISTRI: "Registri KJSU",
};
export const STATUS_ANTRIAN: Record<StatusAntrian, { label: string; tone: "neutral" | "warning" | "info" | "success" | "danger" }> = {
  PENDING: { label: "Menunggu", tone: "warning" },
  PROSES: { label: "Diproses", tone: "info" },
  TERKIRIM: { label: "Terkirim", tone: "success" },
  GAGAL: { label: "Gagal", tone: "danger" },
  DILEWATI: { label: "Tidak ada data", tone: "neutral" },
};

export type Ringkasan = {
  total_selesai: number;
  total_terkirim: number;
  persen: number | null;
  per_hari: { tanggal: string; selesai: number; terkirim: number; gagal: number; persen: number | null }[];
  per_unit: { unit: string; selesai: number; terkirim: number; persen: number | null }[];
};
export type Prasyarat = {
  integrasi: { aktif: boolean; mode: string; organization_id: string | null; kredensial_lengkap: boolean; koordinat_lengkap?: boolean };
  items: { kode: string; label: string; total: number; ok: number; persen: number | null; wajib: boolean; tanpa_nik?: number }[];
};
export type AntrianRow = {
  id: number;
  kunjungan_id: number;
  resource: Fase;
  status: StatusAntrian;
  attempts: number;
  next_attempt_at: string;
  last_error: string | null;
  prasyarat: string[] | null;
  catatan: string[] | null;
  terkirim_at: string | null;
  updated_at: string;
  no_registrasi: string;
  jenis: string;
  waktu_selesai: string | null;
  pasien_nama: string;
  no_rm: string;
  unit_nama: string;
};

export const ssKeys = { all: ["satusehat"] as const };

/** Status integrasi ringkas — dipakai tombol SATUSEHAT di menu lain (pasien, master). */
export function useSsStatus() {
  return useQuery({ queryKey: ["satusehat", "status"], queryFn: () => api.get<{ aktif: boolean; mode: string }>("/satusehat/status"), staleTime: 60_000 });
}

/** Hasil pencarian IHS pasien (NIK / NIK ibu untuk bayi). */
export type IhsPasienHasil = {
  id: number;
  ihs_number: string | null;
  pesan: string;
  bisa_daftar_bayi?: boolean;
  kandidat?: { ihs_number: string | null; nama: string | null; tanggal_lahir: string | null; jenis_kelamin: string | null; kelahiran_ke: number | null }[];
};

export function useRingkasan(dari: string, sampai: string) {
  return useQuery({ queryKey: ["satusehat", "ringkasan", dari, sampai], queryFn: () => api.get<Ringkasan>("/satusehat/ringkasan", { dari, sampai }) });
}
export function usePrasyarat() {
  return useQuery({ queryKey: ["satusehat", "prasyarat"], queryFn: () => api.get<Prasyarat>("/satusehat/prasyarat") });
}
export function useAntrian(params: { status?: string; resource?: string; q?: string; page?: number }) {
  return useQuery({ queryKey: ["satusehat", "antrian", params], queryFn: () => api.list<AntrianRow>("/satusehat/antrian", params), placeholderData: keepPreviousData, refetchInterval: 30_000 });
}

/** Mutasi umum yang menyegarkan seluruh cache SATUSEHAT setelah berhasil. */
export function useSsMutation<TArgs, TRes = unknown>(fn: (args: TArgs) => Promise<TRes>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: ssKeys.all }) });
}

export type LocationRow = { id: number; kode: string; nama: string; jenis?: string; unit_nama?: string; location_id: string | null; mapping_id: number | null };
export function useLocations() {
  return useQuery({ queryKey: ["satusehat", "location"], queryFn: () => api.get<{ units: LocationRow[]; kamar: LocationRow[] }>("/satusehat/location") });
}

export type MappingJenis = "barang" | "barang-alkes" | "lab-parameter" | "layanan";
export type MappingRow = { id: number; kode: string; nama: string; satuan?: string; kekuatan?: string | null; induk?: string | null; kode_map: string | null };
export function useMapping(jenis: MappingJenis, params: { q?: string; belum?: boolean; page?: number }) {
  return useQuery({
    queryKey: ["satusehat", "mapping", jenis, params],
    queryFn: () => api.list<MappingRow>(`/satusehat/mapping/${jenis}`, { ...params, belum: params.belum ? "true" : undefined }),
    placeholderData: keepPreviousData,
  });
}

export type KunjunganDetail = {
  kunjungan: { id: number; no_registrasi: string; jenis: string; status: string; waktu_daftar: string; waktu_selesai: string | null; pasien_nama: string; no_rm: string; ihs_number: string | null; unit_nama: string };
  antrian: (AntrianRow & { last_bundle: unknown; last_response: unknown; resource_ids: { type: string; id: string; entitas: string; entitas_id: number }[] | null })[];
  resources: { entitas: string; entitas_id: number; resource_type: string; resource_id: string; created_at: string }[];
};
export function useKunjunganSs(id: number) {
  return useQuery({ queryKey: ["satusehat", "kunjungan", id], queryFn: () => api.get<KunjunganDetail>(`/satusehat/kunjungan/${id}`) });
}
export type Pratinjau = Record<Fase, { entry: number; missing: string[]; warnings: string[]; bundle: unknown }>;

// ---- SIRANAP ----------------------------------------------------------------
export type KetersediaanRow = {
  unit_id: number;
  unit_nama: string;
  kelas_id: number;
  kelas_nama: string;
  jumlah_ruang: number;
  jumlah: number;
  terpakai: number;
  prepare: number;
  antrian: number;
  kosong: number;
  rusak: number;
  terpakai_l: number;
  terpakai_p: number;
  mapping_id: number | null;
  id_tt: string | null;
  ruang: string | null;
  id_t_tt: string | null;
  last_sent_at: string | null;
  last_status: string | null;
  mapping_aktif: number | null;
};
export function useKetersediaan() {
  return useQuery({ queryKey: ["satusehat", "siranap"], queryFn: () => api.get<{ aktif: boolean; rows: KetersediaanRow[] }>("/siranap/ketersediaan"), refetchInterval: 60_000 });
}
