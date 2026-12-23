"use client";

/**
 * KONSULTASI ANTAR DOKTER — hook data (/api/v1/konsul).
 * Query per kunjungan memakai kunci ["rme", kid, "konsul"] sehingga ikut
 * ter-refresh otomatis oleh event socket "rme:update" di ruang kerja RME.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

export type StatusKonsul = "DIMINTA" | "DIBACA" | "DIJAWAB" | "BATAL";

export type Konsul = {
  id: number;
  no_konsul: string;
  kunjungan_id: number;
  dari_nakes_id: number;
  dari_unit_id: number;
  ke_nakes_id: number | null;
  ke_unit_id: number | null;
  jenis: "KONSUL" | "RAWAT_BERSAMA" | "ALIH_RAWAT";
  urgensi: "BIASA" | "CITO";
  pertanyaan: string;
  ringkasan_klinis: string | null;
  status: StatusKonsul;
  jawaban_temuan: string | null;
  jawaban_saran: string | null;
  rekomendasi: "TIDAK_ADA" | "RAWAT_BERSAMA" | "ALIH_RAWAT" | "KONSUL_LANJUT" | null;
  dijawab_at: string | null;
  dibaca_at: string | null;
  alasan_batal: string | null;
  created_by: number | null;
  created_at: string;
  // join
  no_registrasi: string;
  kunjungan_jenis: string;
  no_rm: string;
  pasien_nama: string;
  jenis_kelamin: string;
  tanggal_lahir: string;
  dari_nama: string;
  dari_unit_nama: string;
  ke_nama: string | null;
  ke_unit_nama: string | null;
  penjawab_nama: string | null;
};

export const STATUS_KONSUL: Record<string, { label: string; tone: Tone }> = {
  DIMINTA: { label: "Menunggu", tone: "warning" },
  DIBACA: { label: "Dibaca", tone: "info" },
  DIJAWAB: { label: "Dijawab", tone: "success" },
  BATAL: { label: "Batal", tone: "neutral" },
};
export const JENIS_KONSUL = [
  { value: "KONSUL", label: "Konsultasi" },
  { value: "RAWAT_BERSAMA", label: "Rawat bersama" },
  { value: "ALIH_RAWAT", label: "Alih rawat" },
];
export const REKOMENDASI = [
  { value: "TIDAK_ADA", label: "Tidak ada tindak lanjut khusus" },
  { value: "RAWAT_BERSAMA", label: "Rawat bersama" },
  { value: "ALIH_RAWAT", label: "Alih rawat (DPJP pindah)" },
  { value: "KONSUL_LANJUT", label: "Perlu konsul lanjutan" },
];
export const labelJenis = (v: string) => JENIS_KONSUL.find((x) => x.value === v)?.label ?? v;
export const labelRekomendasi = (v?: string | null) => REKOMENDASI.find((x) => x.value === v)?.label ?? "-";

export const konsulKeys = {
  kunjungan: (kid: number) => ["rme", kid, "konsul"] as const,
  inbox: (p: Record<string, string>) => ["konsul", "inbox", p] as const,
  detail: (id: number) => ["konsul", "detail", id] as const,
};

export function useKonsulKunjungan(kid: number) {
  return useQuery({ queryKey: konsulKeys.kunjungan(kid), queryFn: ({ signal }) => api.get<Konsul[]>(`/konsul/kunjungan/${kid}`, undefined, signal), enabled: kid > 0 });
}

export function useKonsulInbox(p: { kotak: string; status: string; q: string }) {
  return useQuery({
    queryKey: konsulKeys.inbox(p),
    queryFn: ({ signal }) => api.get<Konsul[]>("/konsul/inbox", { kotak: p.kotak, status: p.status || undefined, q: p.q || undefined }, signal),
    refetchInterval: 60_000, // cadangan bila koneksi socket terputus
  });
}

export function useKonsul(id: number | null) {
  return useQuery({ queryKey: konsulKeys.detail(id ?? 0), queryFn: ({ signal }) => api.get<Konsul>(`/konsul/${id}`, undefined, signal), enabled: !!id });
}

/** Semua mutasi konsul → segarkan inbox, detail, dan daftar per kunjungan. */
export function useKonsulMutation<V, R = Konsul>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["konsul"] });
      qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === "rme" && q.queryKey[2] === "konsul" });
    },
  });
}

export type KonsulInput = {
  kunjungan_id: number;
  dari_nakes_id?: number | null;
  ke_nakes_id?: number | null;
  ke_unit_id?: number | null;
  jenis: string;
  urgensi: string;
  pertanyaan: string;
  ringkasan_klinis?: string | null;
};
export const konsulApi = {
  buat: (d: KonsulInput) => api.post<Konsul>("/konsul", d),
  baca: (id: number) => api.post<Konsul>(`/konsul/${id}/baca`),
  jawab: (id: number, d: { jawaban_temuan: string; jawaban_saran: string; rekomendasi: string }) => api.post<Konsul>(`/konsul/${id}/jawab`, d),
  batal: (id: number, alasan: string) => api.post<Konsul>(`/konsul/${id}/batal`, { alasan }),
};
