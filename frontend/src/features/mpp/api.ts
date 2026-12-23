"use client";

/**
 * API MANAJER PELAYANAN PASIEN (MPP / case manager) — /api/v1/mpp (backlog P1-08, STARKES).
 * Formulir A (skrining → asesmen → identifikasi masalah → perencanaan) dan Formulir B
 * (catatan implementasi) per kunjungan rawat inap; estimasi pulang disalin ke rencana pulang
 * (Manajemen Bed).
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

export type StatusMpp = "SKRINING" | "ASESMEN" | "PERENCANAAN" | "MONITORING" | "TERMINASI" | "TIDAK_PERLU";
export type Butir = { kode: string; label: string };
export type KonstantaMpp = {
  skrining: Butir[];
  asesmen: Butir[];
  masalah: Butir[];
  rencana_pulang: Butir[];
  jenis_catatan: Record<string, string>;
  alasan_terminasi: Record<string, string>;
  status: Record<StatusMpp, string>;
};

export type WorklistMpp = {
  kunjungan_id: number;
  no_registrasi: string;
  kunjungan_status: string;
  waktu_mulai: string | null;
  waktu_daftar: string;
  waktu_selesai: string | null;
  unit_id: number;
  unit_nama: string;
  pasien_id: number;
  no_rm: string | null;
  pasien_nama: string;
  rahasia?: boolean;
  jenis_kelamin: "L" | "P";
  tanggal_lahir: string | null;
  umur_tahun: number;
  penjamin_nama: string;
  penjamin_jenis: string;
  dokter_nama: string | null;
  bed_nama: string | null;
  kasus_id: number | null;
  mpp_status: StatusMpp | null;
  mpp_nama: string | null;
  mpp_pengguna_id: number | null;
  skrining_skor: number | null;
  estimasi_los_hari: number | null;
  mpp_estimasi_pulang: string | null;
  mpp_diperbarui: string | null;
  estimasi_pulang: string | null;
  order_pulang_at: string | null;
  catatan_terakhir: string | null;
  readmisi_30: boolean;
  los_hari: number;
  lewat_estimasi: boolean;
  saran_skrining: string[];
};

export type KasusMpp = {
  id: number;
  kunjungan_id: number;
  pasien_id: number;
  status: StatusMpp;
  mpp_pengguna_id: number | null;
  mpp_nama: string | null;
  skrining: string[];
  skrining_skor: number;
  skrining_catatan: string | null;
  skrining_at: string | null;
  perlu_mpp: boolean;
  asesmen: Record<string, string>;
  asesmen_at: string | null;
  masalah: string[];
  masalah_catatan: string | null;
  rencana: string | null;
  tujuan: string | null;
  estimasi_los_hari: number | null;
  estimasi_pulang: string | null;
  rencana_pulang: string[];
  terminasi_at: string | null;
  terminasi_alasan: string | null;
  terminasi_kepuasan: "PUAS" | "TIDAK_PUAS" | "ABSTAIN" | null;
  terminasi_catatan: string | null;
  created_at: string;
  updated_at: string;
};

export type CatatanMpp = { id: number; kasus_id: number; waktu: string; jenis: string; isi: string; petugas_id: number | null; petugas_nama: string | null; created_at: string };

export type KunjunganMpp = {
  id: number;
  no_registrasi: string;
  status: string;
  waktu_mulai: string | null;
  waktu_daftar: string;
  waktu_selesai: string | null;
  keluhan_utama: string | null;
  cara_pulang: string | null;
  unit_nama: string;
  penjamin_nama: string;
  penjamin_jenis: string;
  kelas_nama: string | null;
  dokter_nama: string | null;
  bed_nama: string | null;
  no_rm: string;
  pasien_nama: string;
  jenis_kelamin: "L" | "P";
  tanggal_lahir: string | null;
  alamat: string | null;
  umur_tahun: number;
  estimasi_pulang: string | null;
  estimasi_sumber: "DPJP" | "MPP" | "PERAWAT" | null;
  order_pulang_at: string | null;
  keluar_ruang_at: string | null;
  diagnosis: string | null;
  biaya_berjalan: number | string | null;
  readmisi_30: boolean;
  los_hari: number | null;
};

export type DetailMpp = {
  kasus: KasusMpp | null;
  catatan: CatatanMpp[];
  kunjungan: KunjunganMpp | null;
  /** Formulir asesmen dinamis RENCANA_PULANG terakhir (discharge planning keperawatan). */
  form_rencana_pulang: { id: number; waktu: string; data: Record<string, unknown> } | null;
  saran_skrining: string[];
};

export const STATUS_MPP: Record<StatusMpp | "BELUM", { label: string; tone: Tone }> = {
  BELUM: { label: "Belum skrining", tone: "warning" },
  SKRINING: { label: "Skrining", tone: "neutral" },
  ASESMEN: { label: "Asesmen", tone: "info" },
  PERENCANAAN: { label: "Perencanaan", tone: "accent" },
  MONITORING: { label: "Implementasi & monitoring", tone: "primary" },
  TERMINASI: { label: "Terminasi", tone: "success" },
  TIDAK_PERLU: { label: "Tidak perlu MPP", tone: "neutral" },
};
export const LABEL_KEPUASAN = { PUAS: "Puas", TIDAK_PUAS: "Tidak puas", ABSTAIN: "Tidak menyatakan" } as const;

export const mppKeys = {
  all: ["mpp"] as const,
  konstanta: ["mpp", "konstanta"] as const,
  worklist: (p: object) => ["mpp", "worklist", p] as const,
  detail: (kid: number) => ["mpp", "detail", kid] as const,
};

export const useKonstantaMpp = () => useQuery({ queryKey: mppKeys.konstanta, queryFn: ({ signal }) => api.get<KonstantaMpp>("/mpp/konstanta", undefined, signal), staleTime: 30 * 60_000 });

export const useWorklistMpp = (p: { unit_id: string; q: string; saya: boolean }) =>
  useQuery({
    queryKey: mppKeys.worklist(p),
    queryFn: ({ signal }) => api.get<WorklistMpp[]>("/mpp/worklist", { unit_id: p.unit_id || undefined, q: p.q || undefined, saya: p.saya ? 1 : undefined }, signal),
    placeholderData: keepPreviousData,
    refetchInterval: 120_000,
  });

export const useDetailMpp = (kid: number) => useQuery({ queryKey: mppKeys.detail(kid), queryFn: ({ signal }) => api.get<DetailMpp>(`/mpp/kunjungan/${kid}`, undefined, signal), enabled: kid > 0 });

export const useUnitRawatMpp = () =>
  useQuery({
    queryKey: ["mpp", "unit-rawat"],
    queryFn: ({ signal }) => api.get<{ value: number; label: string }[]>("/master/unit/options", { jenis: ["RAWAT_INAP", "ICU", "HCU", "ICCU", "NICU", "PICU", "PERINATOLOGI", "JIWA", "VK"] }, signal),
    staleTime: 10 * 60_000,
  });

export function useMppAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "put" | "delete"; path: string; body?: unknown }) => (method === "delete" ? api.delete<unknown>(path, body) : api[method]<unknown>(path, body)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mppKeys.all });
      // Estimasi pulang MPP disalin ke rencana pulang (Manajemen Bed).
      qc.invalidateQueries({ queryKey: ["bed"] });
    },
  });
}
