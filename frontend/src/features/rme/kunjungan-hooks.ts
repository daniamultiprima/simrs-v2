"use client";

/**
 * Hook kunjungan yang dipakai modul RME (worklist & ruang kerja).
 * Endpoint milik modul kunjungan (/api/v1/kunjungan). Dibuat tipis di sini
 * agar modul RME tidak bergantung pada file fitur lain.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Kunjungan } from "@/lib/types";
import type { KunjunganDetail } from "./types";

export const kunjunganKeys = {
  all: ["kunjungan"] as const,
  list: (p: Record<string, unknown>) => ["kunjungan", "list", p] as const,
  detail: (id: number) => ["kunjungan", "detail", id] as const,
};

export type KunjunganQuery = {
  jenis?: "RJ" | "IGD" | "RI";
  unit_id?: number | string;
  dokter_id?: number | string;
  status?: string;
  tanggal?: string;
  aktif?: boolean;
  q?: string;
  page?: number;
  limit?: number;
};

export function useKunjunganList(params: KunjunganQuery, opts: { refetchInterval?: number } = {}) {
  return useQuery({
    queryKey: kunjunganKeys.list(params),
    queryFn: ({ signal }) => api.list<Kunjungan>("/kunjungan", params, signal),
    placeholderData: keepPreviousData,
    refetchInterval: opts.refetchInterval,
  });
}

export function useKunjungan(id: number) {
  return useQuery({
    queryKey: kunjunganKeys.detail(id),
    queryFn: ({ signal }) => api.get<KunjunganDetail>(`/kunjungan/${id}`, undefined, signal),
    enabled: id > 0,
  });
}

/** Aksi status kunjungan: mulai layani, pulangkan, batalkan. */
export function useKunjunganAction() {
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: kunjunganKeys.all });
  return {
    mulai: useMutation({ mutationFn: (id: number) => api.post<Kunjungan>(`/kunjungan/${id}/mulai`), onSuccess: done }),
    pulang: useMutation({
      mutationFn: ({ id, ...body }: { id: number; cara_pulang: string; keadaan_pulang?: string | null; waktu_selesai?: string; catatan?: string | null; kontrol_tanggal?: string | null }) =>
        api.post<Kunjungan>(`/kunjungan/${id}/pulang`, body),
      onSuccess: () => {
        done();
        qc.invalidateQueries({ queryKey: ["rawat-inap"] });
        // Pulang rawat inap = biaya kamar final → tagihan berubah.
        qc.invalidateQueries({ queryKey: ["billing"] });
      },
    }),
    batal: useMutation({ mutationFn: ({ id, alasan }: { id: number; alasan: string }) => api.post<Kunjungan>(`/kunjungan/${id}/batal`, { alasan }), onSuccess: done }),
  };
}
