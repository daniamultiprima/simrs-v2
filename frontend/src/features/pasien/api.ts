/**
 * Hook data untuk modul pasien (React Query).
 * Komponen cukup memanggil hook ini; urusan cache & refresh diatur di sini.
 */
"use client";

import { useMutation, useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Pasien } from "@/lib/types";

export const pasienKeys = {
  all: ["pasien"] as const,
  list: (params: Record<string, unknown>) => ["pasien", "list", params] as const,
  detail: (id: number) => ["pasien", "detail", id] as const,
  riwayat: (id: number) => ["pasien", "riwayat", id] as const,
};

export function usePasienList(params: { q?: string; page?: number; limit?: number; jenis_kelamin?: string }) {
  return useQuery({
    queryKey: pasienKeys.list(params),
    queryFn: ({ signal }) => api.list<Pasien>("/pasien", params, signal),
    placeholderData: keepPreviousData, // tabel tidak "berkedip" saat ganti halaman
  });
}

export function usePasien(id: number | null | undefined) {
  return useQuery({
    queryKey: pasienKeys.detail(id ?? 0),
    queryFn: ({ signal }) => api.get<Pasien>(`/pasien/${id}`, undefined, signal),
    enabled: Boolean(id),
  });
}

export type RiwayatKunjungan = {
  id: number;
  no_registrasi: string;
  jenis: "RJ" | "IGD" | "RI";
  status: string;
  waktu_daftar: string;
  waktu_selesai: string | null;
  unit_nama: string;
  dokter_nama: string | null;
  penjamin_nama: string;
  diagnosa: string | null;
};

export function useRiwayatPasien(id: number) {
  return useQuery({
    queryKey: pasienKeys.riwayat(id),
    queryFn: ({ signal }) => api.get<RiwayatKunjungan[]>(`/pasien/${id}/riwayat`, undefined, signal),
  });
}

export function useSavePasien() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id?: number; data: Partial<Pasien> }) => (id ? api.patch<Pasien>(`/pasien/${id}`, data) : api.post<Pasien>("/pasien", data)),
    onSuccess: (pasien) => {
      qc.invalidateQueries({ queryKey: pasienKeys.all });
      qc.setQueryData(pasienKeys.detail(pasien.id), pasien);
    },
  });
}

export function useDeletePasien() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.delete(`/pasien/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: pasienKeys.all }),
  });
}
