"use client";

/**
 * MONITOR INTEGRASI — /api/v1/monitor-integrasi (baca saja; izin satusehat.lihat / bpjs.lihat /
 * sistem.integrasi — backend hanya mengembalikan layanan yang diizinkan).
 */
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type Layanan = { kode: string; nama: string };

export type LogRingkas = {
  id: number;
  kode: string;
  arah: "KELUAR" | "MASUK";
  method: string | null;
  endpoint: string | null;
  /** Identitas klien API (client ID / cons ID — bukan rahasia). */
  klien?: string | null;
  status_http: number | null;
  kode_respon: string | null;
  pesan: string | null;
  durasi_ms: number | null;
  created_at: string;
  pengguna_nama: string | null;
  sukses: boolean;
};
export type LogDetail = LogRingkas & { request: string | null; response: string | null };

export type Analitik = {
  dari: string;
  sampai: string;
  ringkasan: { total: number; gagal: number; sukses: number; rasio_sukses: number | null; rata_ms: number | null };
  per_hari: { tanggal: string; kode: string; total: number; gagal: number; rata_ms: number | null }[];
  per_layanan: { kode: string; total: number; gagal: number; rata_ms: number | null; maks_ms: number | null; lambat: number; terakhir: string | null }[];
  galat_teratas: { kode: string; kode_galat: string; pesan: string; jumlah: number; terakhir: string }[];
  satusehat: { per_fase: { fase: string; status: string; jumlah: number }[]; tertunda: { status: string; jumlah: number }[] } | null;
  taskid: { task_id: number; total: number; terkirim: number; gagal: number }[] | null;
};

export type FilterDasar = { kode?: string; dari?: string; sampai?: string };

const keys = {
  layanan: ["monitor-integrasi", "layanan"] as const,
  analitik: (f: FilterDasar) => ["monitor-integrasi", "analitik", f] as const,
  log: (f: object) => ["monitor-integrasi", "log", f] as const,
  detail: (id: number) => ["monitor-integrasi", "detail", id] as const,
};

export function useLayananIntegrasi() {
  return useQuery({ queryKey: keys.layanan, queryFn: ({ signal }) => api.get<Layanan[]>("/monitor-integrasi/layanan", undefined, signal), staleTime: 10 * 60_000 });
}

export function useAnalitikIntegrasi(f: FilterDasar) {
  return useQuery({
    queryKey: keys.analitik(f),
    queryFn: ({ signal }) => api.get<Analitik>("/monitor-integrasi/analitik", f, signal),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
}

export function useLogIntegrasi(f: FilterDasar & { status?: string; q?: string; page?: number }) {
  return useQuery({
    queryKey: keys.log(f),
    queryFn: ({ signal }) => api.list<LogRingkas>("/monitor-integrasi/log", { ...f, limit: 25 }, signal),
    placeholderData: keepPreviousData,
  });
}

export function useLogDetail(id: number | null) {
  return useQuery({
    queryKey: keys.detail(id ?? 0),
    queryFn: ({ signal }) => api.get<LogDetail>(`/monitor-integrasi/log/${id}`, undefined, signal),
    enabled: id != null,
  });
}
