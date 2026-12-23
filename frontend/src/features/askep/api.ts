"use client";

/** ASUHAN KEPERAWATAN (SDKI–SLKI–SIKI) — hook data (/api/v1/askep). */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type Luaran = { kode: string; nama: string; kriteria: string[] };
export type Intervensi = { kode: string; nama: string; tindakan: { observasi?: string[]; terapeutik?: string[]; edukasi?: string[]; kolaborasi?: string[] } | null };
export type DiagnosaDetail = { kode: string; nama: string; kategori: string; luaran: Luaran[]; intervensi: Intervensi[] };

export type KriteriaNilai = { nama: string; awal?: number; target: number };
export type CatatanAskep = {
  id: number;
  rencana_id: number;
  jenis: "IMPLEMENTASI" | "EVALUASI";
  waktu: string;
  shift: "PAGI" | "SORE" | "MALAM" | null;
  tindakan: string | null;
  s: string | null;
  o: string | null;
  a: string | null;
  p: string | null;
  status_masalah: "TERATASI" | "TERATASI_SEBAGIAN" | "BELUM_TERATASI" | null;
  petugas_nama: string | null;
  created_by: number;
  created_at: string;
};
export type Rencana = {
  id: number;
  diagnosa_kode: string;
  diagnosa_nama: string;
  penyebab: string | null;
  tanda_gejala: string | null;
  luaran: { kode: string; nama: string; kriteria: KriteriaNilai[] }[];
  intervensi: string[];
  intervensi_detail: { kode: string; nama: string; tindakan: Intervensi["tindakan"] }[];
  target_waktu: string | null;
  status: "AKTIF" | "TERATASI" | "DIHENTIKAN";
  petugas_nama: string | null;
  created_by: number;
  created_at: string;
  catatan: CatatanAskep[];
};

export const STATUS_MASALAH = [
  { value: "BELUM_TERATASI", label: "Belum teratasi" },
  { value: "TERATASI_SEBAGIAN", label: "Teratasi sebagian" },
  { value: "TERATASI", label: "Teratasi" },
];
export const SKALA = [1, 2, 3, 4, 5].map((n) => ({ value: n, label: String(n) }));

export const askepKey = (kid: number) => ["rme", kid, "askep"] as const;

export function useAskep(kid: number) {
  return useQuery({ queryKey: askepKey(kid), queryFn: ({ signal }) => api.get<Rencana[]>(`/askep/kunjungan/${kid}`, undefined, signal), enabled: kid > 0 });
}
export function useDiagnosaAskep(kode: string | null) {
  return useQuery({ queryKey: ["askep", "dx", kode], queryFn: ({ signal }) => api.get<DiagnosaDetail>(`/askep/master/diagnosa/${encodeURIComponent(kode!)}`, undefined, signal), enabled: !!kode, staleTime: 10 * 60_000 });
}
export function useAskepMutation<V, R = unknown>(kid: number, fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: askepKey(kid) }) });
}

export type RencanaInput = {
  diagnosa_kode: string;
  penyebab?: string | null;
  tanda_gejala?: string | null;
  luaran: { kode: string; kriteria: KriteriaNilai[] }[];
  intervensi: string[];
  target_waktu?: string | null;
};
export const askepApi = {
  buat: (kid: number, d: RencanaInput) => api.post(`/askep/kunjungan/${kid}/rencana`, d),
  ubahStatus: (id: number, status: Rencana["status"]) => api.patch(`/askep/rencana/${id}`, { status }),
  hapus: (id: number, alasan: string) => api.delete(`/askep/rencana/${id}`, { alasan }),
  implementasi: (id: number, d: { waktu?: string; tindakan: string }) => api.post(`/askep/rencana/${id}/implementasi`, d),
  evaluasi: (id: number, d: { waktu?: string; shift: string; s?: string; o?: string; a?: string; p?: string; status_masalah: string }) => api.post(`/askep/rencana/${id}/evaluasi`, d),
  hapusCatatan: (id: number, alasan: string) => api.delete(`/askep/catatan/${id}`, { alasan }),
};
