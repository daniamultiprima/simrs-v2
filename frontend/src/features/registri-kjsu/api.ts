/**
 * Hook & tipe REGISTRI KJSU (kanker, jantung, stroke, uronefrologi — N1-13). Backend: modules/registri-kjsu.
 */
"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { StatusAntrian } from "@/features/satusehat/api";

export type JenisRegistri = "KANKER" | "STROKE" | "JANTUNG" | "URONEFRO";
export type StatusRegistri = "KANDIDAT" | "DRAF" | "DIAJUKAN" | "TERVERIFIKASI" | "BUKAN_KASUS";
export const STATUS_TONE: Record<StatusRegistri, "neutral" | "warning" | "info" | "success" | "danger"> = {
  KANDIDAT: "neutral", DRAF: "warning", DIAJUKAN: "info", TERVERIFIKASI: "success", BUKAN_KASUS: "neutral",
};
export type KasusRow = {
  id: number; jenis: JenisRegistri; pasien_id: number; kunjungan_id: number; icd10_kode: string; icd10_nama: string | null; tanggal_diagnosis: string;
  status: StatusRegistri; diajukan_at: string | null; verifikasi_at: string | null; catatan_verifikasi: string | null; alasan_bukan_kasus: string | null;
  no_rm: string; pasien_nama: string; jenis_kelamin: string; no_registrasi: string; kunjungan_jenis: string; tanggal_kunjungan: string; unit_nama: string;
  registrar_nama: string | null; verifikator_nama: string | null; satusehat_status: StatusAntrian | null; sisa_hari_kerja: number | null;
};
export type DataRegistri = Record<string, unknown>;
export type KasusDetail = KasusRow & {
  data: DataRegistri; registrar_id: number | null; verifikator_id: number | null; indikator: Record<string, number | null>;
  kelengkapan: Record<string, string>; diagnosa_kunjungan: { id: number; icd10_kode: string; nama: string; tipe: string }[];
  satusehat: { status: StatusAntrian; last_error: string | null; prasyarat: string[] | null; catatan: string[] | null } | null;
};
export type Opsi = {
  jenis: Record<JenisRegistri, { label: string; usecase: string; pengampu: string }>;
  status: Record<StatusRegistri, string>;
  batas_hari_kerja: number;
  kanker: { t: string[]; n: string[]; m: string[]; stadium: Record<string, string>; dasar: Record<string, string>; terapi: Record<string, string> };
  stroke: { jenis: Record<string, string> };
  jantung: { kategori: Record<string, string> };
  uronefro: { kategori: Record<string, string>; lokasi_batu: Record<string, string> };
};

export const useOpsiRegistri = () => useQuery({ queryKey: ["registri", "opsi"], queryFn: () => api.get<Opsi>("/registri-kjsu/opsi"), staleTime: 60 * 60_000 });
export const useWorklist = (q: Record<string, string | number | undefined>) =>
  useQuery({
    queryKey: ["registri", "list", q],
    queryFn: () => api.list<KasusRow>("/registri-kjsu", { ...q, limit: 20 }) as unknown as Promise<{ data: { rows: KasusRow[]; rekap: { jenis: JenisRegistri; status: StatusRegistri; jumlah: number }[] }; meta: import("@/lib/api").ApiMeta }>,
    placeholderData: keepPreviousData,
  });
export const useKasus = (id: number) => useQuery({ queryKey: ["registri", "detail", id], queryFn: () => api.get<KasusDetail>(`/registri-kjsu/${id}`), enabled: Number.isSafeInteger(id) && id > 0 });
export function useRegistriMutation<TVar, TRes = unknown>(fn: (v: TVar) => Promise<TRes>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: ["registri"] }) });
}
