"use client";

/**
 * Data panel KESEHATAN SISTEM (observabilitas, N2-33) — /api/v1/observabilitas (izin sistem.kelola).
 * Ambang alert disimpan sebagai grup pengaturan `observabilitas` (PUT /pengaturan/observabilitas).
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type Antrean = {
  kode: string;
  label: string;
  tersedia: boolean;
  integrasi_aktif: boolean;
  tertunda?: number;
  tertua_detik?: number;
  gagal_24j?: number;
  galat?: string;
};

export type Pekerja = {
  nama: string;
  interval_detik: number | null;
  instans?: string | null;
  terakhir_mulai?: string | null;
  terakhir_selesai?: string | null;
  terakhir_sukses?: string | null;
  terakhir_gagal?: string | null;
  galat_terakhir?: string | null;
  durasi_ms?: number | null;
  gagal_beruntun: number;
  jumlah_sukses?: number;
  jumlah_gagal?: number;
  status: "SEHAT" | "GAGAL" | "TERLAMBAT" | "BELUM";
  terdaftar_di_instans_ini: boolean;
};

export type AlertObs = {
  id: number;
  kode: string;
  tingkat: "PERINGATAN" | "KRITIS";
  status?: "AKTIF" | "PULIH";
  judul: string;
  pesan: string;
  nilai: number | null;
  mulai_at: string;
  terakhir_dicek: string;
  dikirim_at?: string | null;
  pulih_at?: string | null;
};

export type Ambang = {
  aktif: boolean;
  satusehat_menit: number;
  bpjs_antrean_menit: number;
  notifikasi_menit: number;
  hl7_keluar_menit: number;
  siem_menit: number;
  gagal_24j_maks: number;
  pekerja_gagal_beruntun: number;
  pekerja_kelipatan_interval: number;
  ulang_jam: number;
  email_admin: boolean;
};

export type RuteHttp = { method: string; route: string; total: number; galat_5xx: number; galat_4xx: number; rata_ms?: number | null; p95_ms_maks?: number | null };

export type RingkasanObservabilitas = {
  instans: string;
  kesiapan: {
    status: "siap" | "terganggu" | "tidak_siap";
    cek: { database: { ok: boolean; ms: number; galat?: string }; realtime: { adapter: string; ok: boolean } };
  };
  antrean: Antrean[];
  pekerja: Pekerja[];
  http: { total: number; galat_5xx: number; rute: RuteHttp[] };
  pool: { batas: number; total: number | null; bebas: number | null; antre: number | null; transaksi_aktif: number; transaksi_antre: number; transaksi_maks: number };
  proses: { uptime_detik: number; rss_mb: number; heap_mb: number; node: string };
  alert: AlertObs[];
  ambang: Ambang;
  metrik_aktif: boolean;
};

export const obsKeys = {
  ringkasan: ["observabilitas", "ringkasan"] as const,
  alert: (p: Record<string, unknown>) => ["observabilitas", "alert", p] as const,
};

export function useRingkasanObservabilitas(enabled = true) {
  return useQuery({
    queryKey: obsKeys.ringkasan,
    queryFn: () => api.get<RingkasanObservabilitas>("/observabilitas/ringkasan"),
    enabled,
    refetchInterval: 30_000,
  });
}

export function useRiwayatAlert(params: { status?: string; page?: number }) {
  return useQuery({
    queryKey: obsKeys.alert(params),
    queryFn: ({ signal }) => api.list<AlertObs>("/observabilitas/alert", { ...params, limit: 15 }, signal),
    placeholderData: keepPreviousData,
  });
}

export function useEvaluasiAlert() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ dilewati: boolean; alasan?: string; galat?: string; aktif?: number; baru?: number; pulih?: number; total_aktif?: number }>("/observabilitas/alert/evaluasi"),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["observabilitas"] }),
  });
}

export function useSimpanAmbang() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ nilai, dasar }: { nilai: Ambang; dasar: Ambang }) => api.put<Ambang>("/pengaturan/observabilitas", { ...nilai, _dasar: dasar }),
    onSuccess: () => qc.invalidateQueries({ queryKey: obsKeys.ringkasan }),
  });
}
