/**
 * Hook data modul Akuntansi (React Query) + tipe data.
 * Semua endpoint di /api/v1/akuntansi (lihat backend/src/modules/akuntansi/).
 */
"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type StatusJurnal = "DRAFT" | "DIAJUKAN" | "POSTED" | "DITOLAK" | "DIBATALKAN";

export type Akun = {
  id: number;
  kode: string;
  nama: string;
  induk_id: number | null;
  induk_kode?: string | null;
  level: number;
  tipe: "ASET" | "LIABILITAS" | "EKUITAS" | "PENDAPATAN" | "BEBAN";
  saldo_normal: "D" | "K";
  kategori: string;
  fungsi_beban: string | null;
  arus_kas: string;
  is_header: number;
  aktif: number;
  keterangan: string | null;
  dipakai?: number;
};

export type JurnalRow = {
  id: number;
  no_jurnal: string;
  tanggal: string;
  jenis: string;
  sumber: string;
  ref_tipe: string | null;
  ref_id: number | null;
  keterangan: string;
  total: number;
  status: StatusJurnal;
  dibuat_nama?: string | null;
  disetujui_nama?: string | null;
};

export type JurnalBaris = {
  id: number;
  akun_id: number;
  akun_kode: string;
  akun_nama: string;
  unit_id: number | null;
  unit_nama: string | null;
  penjamin_nama: string | null;
  debit: number;
  kredit: number;
  keterangan: string | null;
};

export type JurnalDetail = JurnalRow & {
  dibuat_oleh: number | null;
  catatan_review: string | null;
  alasan_batal: string | null;
  dibatalkan_nama: string | null;
  asal_no: string | null;
  pembalik_id: number | null;
  balik_tanggal: string | null;
  balik_no: string | null;
  balik_status: string | null;
  dibalik_dari_no: string | null;
  jurnal_asal_id: number | null;
  baris: JurnalBaris[];
};

export type Rekening = { id: number; kode: string; nama: string; jenis: "KAS" | "BANK"; nama_bank: string | null; no_rekening: string | null; akun_id: number; akun_kode: string; akun_nama: string; aktif: number; saldo: number; value: number; label: string };

export const aktKeys = {
  all: ["akuntansi"] as const,
  get: (path: string, params?: object) => ["akuntansi", path, params ?? {}] as const,
};

/** GET generik ke /akuntansi/<path>. */
export function useAkt<T>(path: string, params?: Record<string, string | number | boolean | undefined | null>, opts: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: aktKeys.get(path, params),
    queryFn: ({ signal }) => api.get<T>(`/akuntansi${path}`, params as Record<string, string>, signal),
    placeholderData: keepPreviousData,
    enabled: opts.enabled ?? true,
  });
}

/** GET berpaginasi (data + meta). */
export function useAktList<T, M = Record<string, unknown>>(path: string, params?: Record<string, string | number | boolean | undefined | null>) {
  return useQuery({
    queryKey: aktKeys.get(`${path}#list`, params),
    queryFn: ({ signal }) => api.list<T>(`/akuntansi${path}`, params as Record<string, string>, signal) as Promise<{ data: T[]; meta: M & { page: number; limit: number; total: number; totalPages: number } }>,
    placeholderData: keepPreviousData,
  });
}

/** Mutasi generik; setelah sukses seluruh cache akuntansi disegarkan. */
export function useAktMutation<TBody = unknown, TRes = unknown>(method: "post" | "put" | "patch" | "delete", path: string | ((b: TBody) => string)) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: TBody) => {
      const p = `/akuntansi${typeof path === "function" ? path(body) : path}`;
      // Body DELETE hanya bila berupa objek: `mutate(id)` dengan path fungsi tidak boleh mengirim
      // angka mentah sebagai JSON (ditolak express.json strict → 400 "Format JSON tidak valid").
      if (method === "delete") return api.delete<TRes>(p, body !== null && typeof body === "object" ? body : undefined);
      return api[method]<TRes>(p, body);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: aktKeys.all }),
  });
}

/** Aksi POST dengan path dinamis: mutateAsync({ path: "/jurnal/5/setujui", body: {...} }). */
export function useAktAction<TRes = unknown>() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) => api.post<TRes>(`/akuntansi${path}`, body ?? {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: aktKeys.all }),
  });
}

/** Rekening kas & bank (untuk select). */
export function useRekening() {
  return useAkt<Rekening[]>("/rekening");
}
