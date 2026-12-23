/**
 * Hook data Klien API FHIR (lapisan FHIR R4 internal baca-saja, backend modules/fhir).
 */
"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type KlienApi = {
  id: number;
  client_id: string;
  secret_akhir: string;
  nama: string;
  deskripsi: string | null;
  scopes: string[];
  ip_izin: string[] | null;
  aktif: number;
  kedaluwarsa_at: string | null;
  token_berlaku_sejak: string;
  terakhir_dipakai_at: string | null;
  dicabut_at: string | null;
  alasan_cabut: string | null;
  created_at: string;
  dibuat_oleh: string | null;
};
/** Respons buat/rotasi: secret hanya ada di sini (sekali tampil). */
export type KlienDenganSecret = KlienApi & { client_secret: string };
export type ScopeKatalog = { scope: string; label: string };
export type AksesLog = {
  id: number;
  klien_id: number | null;
  client_id: string | null;
  klien_nama: string | null;
  aksi: "TOKEN" | "READ" | "SEARCH" | "BINARY" | "OPERASI" | "DITOLAK";
  resource: string | null;
  resource_id: string | null;
  parameter: string | null;
  pasien_ids: number[] | null;
  jumlah: number;
  status_http: number;
  ip: string | null;
  created_at: string;
};
export type KlienInput = {
  nama: string;
  deskripsi: string | null;
  scopes: string[];
  ip_izin: string[];
  kedaluwarsa_at: string | null;
  aktif: boolean;
};

const KEY = ["fhir-api"] as const;

export function useKlienList(q: string, page: number) {
  return useQuery({
    queryKey: [...KEY, "klien", q, page],
    queryFn: () => api.list<KlienApi>("/fhir/klien", { q, page, limit: 20 }),
    placeholderData: keepPreviousData,
  });
}

export function useScopeKatalog() {
  return useQuery({ queryKey: [...KEY, "scope"], queryFn: () => api.get<ScopeKatalog[]>("/fhir/klien/scope"), staleTime: 3_600_000 });
}

export function useAksesLog(params: { klien_id: string; aksi: string; page: number }) {
  return useQuery({
    queryKey: [...KEY, "log", params],
    queryFn: () => api.list<AksesLog>("/fhir/akses-log", { ...params, limit: 25 }),
    placeholderData: keepPreviousData,
  });
}

export function useKlienMutation<TVar, TRes = KlienApi>(fn: (v: TVar) => Promise<TRes>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: KEY }) });
}

export const simpanKlien = ({ id, data }: { id?: number; data: Partial<KlienInput> }) =>
  id ? api.patch<KlienApi>(`/fhir/klien/${id}`, data) : api.post<KlienDenganSecret>("/fhir/klien", data);
export const rotasiKlien = (id: number) => api.post<KlienDenganSecret>(`/fhir/klien/${id}/rotasi`);
export const cabutKlien = ({ id, alasan }: { id: number; alasan: string }) => api.post<KlienApi>(`/fhir/klien/${id}/cabut`, { alasan });
