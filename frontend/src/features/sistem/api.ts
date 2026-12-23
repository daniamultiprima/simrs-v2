"use client";

/**
 * Data Konsol Super Admin (React Query): integrasi & kredensial, menu, log, info.
 * Semua endpoint berada di /api/v1/sistem dan diperiksa ulang izinnya di server.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { ME_KEY } from "@/hooks/use-auth";

// ---------------------------------------------------------------------------
// Integrasi
// ---------------------------------------------------------------------------
export type IntegrasiField = {
  key: string;
  label: string;
  type: "text" | "url" | "password" | "number" | "bool" | "select";
  placeholder?: string;
  default_dev?: string;
  rahasia?: boolean;
  /** Nilai field biasa (field rahasia tidak pernah dikirim ke browser). */
  nilai?: string | number | boolean | null;
  /** Untuk field rahasia: apakah sudah terisi & pratinjau tersamar. */
  terisi?: boolean;
  pratinjau?: string;
};

export type Integrasi = {
  kode: string;
  nama: string;
  deskripsi: string;
  aktif: boolean;
  mode: "DEV" | "PROD";
  uji_terakhir_at: string | null;
  uji_status: string | null;
  updated_at: string | null;
  /** Mis. "PEMBAYARAN" untuk payment gateway. */
  kategori?: string | null;
  /** Path webhook yang perlu didaftarkan di dashboard penyedia (digabung dengan URL publik). */
  webhook_path?: string | null;
  /** false = adapter belum punya uji koneksi (tombol disembunyikan). */
  bisa_uji?: boolean;
  fields: IntegrasiField[];
};

export type IntegrasiPayload = {
  aktif: boolean;
  mode: "DEV" | "PROD";
  konfigurasi: Record<string, string | number | boolean | null>;
  /** "" = pertahankan, string = ganti, null = hapus */
  rahasia: Record<string, string | null>;
};

export const sistemKeys = {
  integrasi: ["sistem", "integrasi"] as const,
  log: (p: Record<string, unknown>) => ["sistem", "log", p] as const,
  menu: ["sistem", "menu"] as const,
  info: ["sistem", "info"] as const,
};

export function useIntegrasi() {
  return useQuery({ queryKey: sistemKeys.integrasi, queryFn: () => api.get<Integrasi[]>("/sistem/integrasi") });
}

export function useSimpanIntegrasi() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ kode, data }: { kode: string; data: IntegrasiPayload }) => api.put<Integrasi>(`/sistem/integrasi/${kode}`, data),
    onSuccess: (row) => qc.setQueryData<Integrasi[]>(sistemKeys.integrasi, (old) => old?.map((i) => (i.kode === row.kode ? row : i))),
  });
}

export type HasilUji = { ok: boolean; pesan: string; durasi_ms: number };

export function useUjiIntegrasi() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (kode: string) => api.post<HasilUji>(`/sistem/integrasi/${kode}/uji`),
    onSettled: () => qc.invalidateQueries({ queryKey: sistemKeys.integrasi }),
  });
}

// ---------------------------------------------------------------------------
// Log integrasi
// ---------------------------------------------------------------------------
export type IntegrasiLog = {
  id: number;
  kode: string;
  arah: "KELUAR" | "MASUK";
  method: string | null;
  endpoint: string | null;
  status_http: number | null;
  kode_respon: string | null;
  pesan: string | null;
  durasi_ms: number | null;
  request: string | null;
  response: string | null;
  pengguna_nama: string | null;
  created_at: string;
};

export function useIntegrasiLog(params: { kode?: string; gagal?: string; tanggal?: string; page?: number }) {
  return useQuery({
    queryKey: sistemKeys.log(params),
    queryFn: ({ signal }) => api.list<IntegrasiLog>("/sistem/integrasi-log", { ...params, limit: 25 }, signal),
    placeholderData: keepPreviousData,
  });
}

// ---------------------------------------------------------------------------
// Menu
// ---------------------------------------------------------------------------
export type MenuRow = {
  kode: string;
  induk_kode: string | null;
  label: string;
  ikon: string | null;
  href: string | null;
  izin: string[] | null;
  urutan: number;
  kata_kunci: string | null;
  eksternal: number;
  aktif: number;
  is_sistem: number;
  is_diubah: number;
};

export function useMenuRows() {
  return useQuery({ queryKey: sistemKeys.menu, queryFn: () => api.get<MenuRow[]>("/sistem/menu") });
}

/** Mutasi menu: setelah berhasil, menu di sidebar (GET /auth/me) ikut diperbarui. */
export function useMenuMutation<TVars>(fn: (v: TVars) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: sistemKeys.menu });
      qc.invalidateQueries({ queryKey: ME_KEY });
      qc.invalidateQueries({ queryKey: ["peran", "menu-katalog"] });
    },
  });
}

// ---------------------------------------------------------------------------
// Info sistem
// ---------------------------------------------------------------------------
export type InfoSistem = {
  node: string;
  uptime_detik: number;
  memori_mb: number;
  database: { versi: string; zona: string };
  migrasi: { n: number; terakhir: string | null };
};

export function useInfoSistem(enabled: boolean) {
  return useQuery({ queryKey: sistemKeys.info, queryFn: () => api.get<InfoSistem>("/sistem/info"), enabled, refetchInterval: 30_000 });
}
