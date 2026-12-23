"use client";

/** CLINICAL PATHWAY — hook data (/api/v1/pathway). */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export const KATEGORI_PW = ["ASESMEN", "PENUNJANG", "TINDAKAN", "OBAT", "DIET", "EDUKASI", "MOBILISASI", "OUTCOME", "LAINNYA"] as const;
export type KategoriPw = (typeof KATEGORI_PW)[number];
export const labelKategori = (k: string) => k.charAt(0) + k.slice(1).toLowerCase();

export type Aktivitas = { id?: number; hari_ke: number; kategori: KategoriPw; uraian: string; wajib: boolean | number; urutan: number };
export type Pathway = {
  id: number;
  kode: string;
  nama: string;
  icd10_kode: string | null;
  icd10_nama: string | null;
  los_target_hari: number;
  versi: number;
  aktif: number;
  jumlah_aktivitas?: number;
  jumlah_pasien?: number;
  aktivitas?: Aktivitas[];
};
export type AktivitasPasien = Aktivitas & { id: number; aktif: number; status: "YA" | "TIDAK" | "NA" | null; varian_alasan: string | null; dicatat_at: string | null; wajib: boolean };
export type PathwayPasien = {
  id: number;
  pathway_id: number;
  kode: string;
  nama: string;
  icd10_kode: string | null;
  los_target_hari: number;
  mulai_tanggal: string;
  status: "AKTIF" | "SELESAI" | "KELUAR_PATHWAY";
  alasan_keluar: string | null;
  hari_ke_sekarang: number;
  aktivitas: AktivitasPasien[];
  kepatuhan: { ya: number; tidak: number; belum: number; persen: number | null };
};
export type LaporanKepatuhan = {
  dari: string;
  sampai: string;
  kepatuhan_total: number | null;
  items: { id: number; kode: string; nama: string; los_target_hari: number; pasien: number; ya: number; tidak: number; kepatuhan: number | null; los_rata: number | null }[];
  varian: { uraian: string; varian_alasan: string | null; jumlah: number }[];
};

export const usePathwayList = (q: string) =>
  useQuery({ queryKey: ["pathway", "list", q], queryFn: ({ signal }) => api.get<Pathway[]>("/pathway", { q: q || undefined }, signal) });
export const usePathway = (id: number | null) =>
  useQuery({ queryKey: ["pathway", "detail", id], queryFn: ({ signal }) => api.get<Pathway>(`/pathway/${id}`, undefined, signal), enabled: !!id });
export const usePathwayPasien = (kid: number) =>
  useQuery({ queryKey: ["rme", kid, "pathway"], queryFn: ({ signal }) => api.get<PathwayPasien[]>(`/pathway/kunjungan/${kid}`, undefined, signal), enabled: kid > 0 });
export const usePathwaySaran = (kid: number, enabled: boolean) =>
  useQuery({ queryKey: ["rme", kid, "pathway", "saran"], queryFn: ({ signal }) => api.get<Pathway[]>("/pathway/saran", { kunjungan_id: kid }, signal), enabled: enabled && kid > 0 });
export const useLaporanPathway = (dari: string, sampai: string) =>
  useQuery({ queryKey: ["pathway", "laporan", dari, sampai], queryFn: ({ signal }) => api.get<LaporanKepatuhan>("/pathway/laporan/kepatuhan", { dari, sampai }, signal) });

export function usePathwayMutation<V, R = unknown>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["pathway"] });
      qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === "rme" && q.queryKey[2] === "pathway" });
    },
  });
}

export const pathwayApi = {
  buat: (d: { kode: string; nama: string; icd10_kode?: string | null; los_target_hari: number; aktif?: boolean }) => api.post<Pathway>("/pathway", d),
  ubah: (id: number, d: Partial<{ kode: string; nama: string; icd10_kode: string | null; los_target_hari: number; aktif: boolean }>) => api.patch<Pathway>(`/pathway/${id}`, d),
  simpanAktivitas: (id: number, aktivitas: Aktivitas[]) => api.put<Pathway>(`/pathway/${id}/aktivitas`, { aktivitas }),
  terapkan: (kid: number, pathway_id: number) => api.post<PathwayPasien[]>(`/pathway/kunjungan/${kid}`, { pathway_id }),
  checklist: (ppid: number, d: { aktivitas_id: number; status: "YA" | "TIDAK" | "NA"; varian_alasan?: string | null }) => api.put<PathwayPasien[]>(`/pathway/pasien/${ppid}/checklist`, d),
  status: (ppid: number, d: { status: "SELESAI" | "KELUAR_PATHWAY"; alasan_keluar?: string | null }) => api.post<PathwayPasien[]>(`/pathway/pasien/${ppid}/status`, d),
};
