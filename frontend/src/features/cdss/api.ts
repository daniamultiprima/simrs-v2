"use client";

/** CDSS OBAT — tipe & hook (/api/v1/cdss). */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

export type LevelCdss = "INFO" | "PERINGATAN" | "MAYOR" | "KONTRAINDIKASI";
// kode DOSIS_MAKS_SEKALI | DOSIS_MAKS_HARIAN | DOSIS_MAKS_ANAK: dosis melebihi batas maksimum (ditahan server — kebijakan KFT).
export type Peringatan = { level: LevelCdss; jenis: "ALERGI" | "INTERAKSI" | "DUPLIKASI" | "DOSIS"; pesan: string; rekomendasi?: string | null; barang?: string[]; kode?: string };
export type HasilCek = { peringatan: Peringatan[]; blokir: boolean };

export const LEVEL_TONE: Record<string, Tone> = { INFO: "info", PERINGATAN: "warning", MODERAT: "warning", MINOR: "info", MAYOR: "danger", KONTRAINDIKASI: "danger" };
export const LEVEL_INTERAKSI = ["MINOR", "MODERAT", "MAYOR", "KONTRAINDIKASI"] as const;

export type Interaksi = { id: number; zat_a: string; zat_b: string; level: (typeof LEVEL_INTERAKSI)[number]; keterangan: string; rekomendasi: string | null; aktif: number };
export type Dosis = { id: number; zat: string; maks_sekali_mg: number | null; maks_harian_mg: number | null; anak_maks_mg_kg_hari: number | null; keterangan: string | null; aktif: number };
export type ObatAtribut = { id: number; kode: string; nama: string; nama_generik: string | null; kekuatan: string | null; golongan: string | null; kelas_terapi: string | null; high_alert: number };
export type Override = { id: number; created_at: string; pengguna_nama: string; no_registrasi: string | null; pasien_nama: string | null; no_rm: string | null; no_resep: string | null; alasan: string; peringatan: Peringatan[] };

export function useCdssList<T>(path: string, params: Record<string, string | number | undefined>, enabled = true) {
  return useQuery({ queryKey: ["cdss", path, params], queryFn: ({ signal }) => api.list<T>(path, params, signal), enabled });
}
export function useDosis(q: string) {
  return useQuery({ queryKey: ["cdss", "dosis", q], queryFn: ({ signal }) => api.get<Dosis[]>("/cdss/dosis", { q: q || undefined }, signal) });
}
export function useCdssMutation<V, R = unknown>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: ["cdss"] }) });
}

/** Pemeriksaan resep sebelum dikirim (tidak menyimpan apa pun). */
export const cekResep = (d: { kunjungan_id: number; items: { barang_id: number; qty?: number; signa?: string; racikan_grup?: string | null }[] }) => api.post<HasilCek>("/cdss/cek-resep", d);
