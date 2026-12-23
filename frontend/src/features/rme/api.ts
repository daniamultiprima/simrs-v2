"use client";

/**
 * Hook data RME (React Query). Setiap jenis catatan punya:
 *   useXxx(kunjunganId)        → daftar
 *   useXxxMutations(kunjunganId) → tambah / ubah / hapus
 * Setelah berubah, data terkait (timeline, ringkasan) ikut di-refresh.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Asesmen, Cppt, Diagnosa, FormTemplateLite, Prosedur, ResumeData, TimelineEvent, Tindakan, Triase, Ttv } from "./types";

export const rmeKeys = {
  all: (kid: number) => ["rme", kid] as const,
  part: (kid: number, part: string) => ["rme", kid, part] as const,
};

/** Hook daftar generik untuk sebuah bagian RME. */
function useRmeList<T>(kid: number, part: string) {
  return useQuery({
    queryKey: rmeKeys.part(kid, part),
    queryFn: ({ signal }) => api.get<T[]>(`/rme/kunjungan/${kid}/${part}`, undefined, signal),
    enabled: kid > 0,
  });
}

export const useTtv = (kid: number) => useRmeList<Ttv>(kid, "ttv");
export const useTriase = (kid: number) => useRmeList<Triase>(kid, "triase");
export const useCppt = (kid: number) => useRmeList<Cppt>(kid, "cppt");
export const useAsesmenList = (kid: number) => useRmeList<Asesmen>(kid, "asesmen");
export const useDiagnosa = (kid: number) => useRmeList<Diagnosa>(kid, "diagnosa");
export const useProsedur = (kid: number) => useRmeList<Prosedur>(kid, "prosedur");
export const useTindakan = (kid: number) => useRmeList<Tindakan>(kid, "tindakan");
export const useTimeline = (kid: number) => useRmeList<TimelineEvent>(kid, "timeline");

export function useResume(kid: number) {
  return useQuery({ queryKey: rmeKeys.part(kid, "resume"), queryFn: () => api.get<ResumeData>(`/rme/kunjungan/${kid}/resume`), enabled: kid > 0 });
}

export function useFormTemplates(jenis?: string) {
  return useQuery({
    queryKey: ["rme", "form-template", jenis ?? "all"],
    queryFn: () => api.get<FormTemplateLite[]>("/rme/form-template", jenis ? { jenis } : undefined),
    staleTime: 5 * 60_000,
  });
}

export function useAsesmen(id: number | null) {
  return useQuery({ queryKey: ["rme", "asesmen", id], queryFn: () => api.get<Asesmen>(`/rme/asesmen/${id}`), enabled: Boolean(id) });
}

/**
 * Mutasi generik: setelah sukses, refresh bagian yang diubah + timeline + header kunjungan.
 */
function useRmeMutation<V, R>(kid: number, parts: string[], fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      for (const p of [...parts, "timeline", "resume"]) qc.invalidateQueries({ queryKey: rmeKeys.part(kid, p) });
      qc.invalidateQueries({ queryKey: ["kunjungan"] });
    },
  });
}

export type TtvInput = Partial<Omit<Ttv, "id" | "news2" | "gcs_total" | "imt" | "petugas_nama" | "created_by" | "created_at" | "oksigen_tambahan">> & { oksigen_tambahan?: boolean };

export function useTtvMutations(kid: number) {
  return {
    create: useRmeMutation(kid, ["ttv"], (d: TtvInput) => api.post<Ttv>(`/rme/kunjungan/${kid}/ttv`, d)),
    remove: useRmeMutation(kid, ["ttv"], ({ id, alasan }: { id: number; alasan: string }) => apiDelete(`/rme/ttv/${id}`, { alasan })),
  };
}

export function useTriaseMutation(kid: number) {
  return useRmeMutation(kid, ["triase"], (d: { level: number; keluhan: string; cara_datang?: string | null; data?: Record<string, unknown> }) => api.post<Triase>(`/rme/kunjungan/${kid}/triase`, d));
}

export function useCpptMutations(kid: number) {
  return {
    create: useRmeMutation(kid, ["cppt"], (d: Omit<Partial<Cppt>, "penulis_id" | "tbak"> & { penulis_id?: number | null; tbak?: boolean; tbak_konfirmasi?: boolean; konfirmasi_salin?: boolean }) => api.post<Cppt>(`/rme/kunjungan/${kid}/cppt`, d)),
    update: useRmeMutation(kid, ["cppt"], ({ id, ...d }: Partial<Cppt> & { id: number; konfirmasi_salin?: boolean }) => api.patch<Cppt>(`/rme/cppt/${id}`, d)),
    remove: useRmeMutation(kid, ["cppt"], ({ id, alasan }: { id: number; alasan: string }) => apiDelete(`/rme/cppt/${id}`, { alasan })),
    // dokter_id hanya dipakai Super Admin tanpa tautan nakes (verifikasi atas nama DPJP / pemberi TBaK);
    // akun dokter selalu memverifikasi atas namanya sendiri (diabaikan backend).
    verify: useRmeMutation(kid, ["cppt"], ({ id, dokter_id }: { id: number; dokter_id?: number | null }) => api.post<Cppt>(`/rme/cppt/${id}/verifikasi`, dokter_id ? { dokter_id } : undefined)),
  };
}

export function useAsesmenMutations(kid: number) {
  const qc = useQueryClient();
  const after = () => qc.invalidateQueries({ queryKey: ["rme", "asesmen"] });
  return {
    create: useRmeMutation(kid, ["asesmen"], (d: { template_id: number; data: Record<string, unknown> }) => api.post<Asesmen>(`/rme/kunjungan/${kid}/asesmen`, d)),
    update: useRmeMutation(kid, ["asesmen"], async ({ id, data }: { id: number; data: Record<string, unknown> }) => {
      const r = await api.patch<Asesmen>(`/rme/asesmen/${id}`, { data });
      after();
      return r;
    }),
    remove: useRmeMutation(kid, ["asesmen"], ({ id, alasan }: { id: number; alasan: string }) => apiDelete(`/rme/asesmen/${id}`, { alasan })),
  };
}

export function useDiagnosaMutations(kid: number) {
  return {
    create: useRmeMutation(kid, ["diagnosa"], (d: { icd10_kode: string; tipe?: string; keterangan?: string | null }) => api.post<Diagnosa>(`/rme/kunjungan/${kid}/diagnosa`, d)),
    update: useRmeMutation(kid, ["diagnosa"], ({ id, ...d }: { id: number; tipe?: string; kasus?: string }) => api.patch<Diagnosa>(`/rme/diagnosa/${id}`, d)),
    remove: useRmeMutation(kid, ["diagnosa"], ({ id, alasan }: { id: number; alasan: string }) => apiDelete(`/rme/diagnosa/${id}`, { alasan })),
    createProsedur: useRmeMutation(kid, ["prosedur"], (d: { icd9_kode: string; keterangan?: string | null }) => api.post<Prosedur>(`/rme/kunjungan/${kid}/prosedur`, d)),
    removeProsedur: useRmeMutation(kid, ["prosedur"], ({ id, alasan }: { id: number; alasan: string }) => apiDelete(`/rme/prosedur/${id}`, { alasan })),
  };
}

export function useTindakanMutations(kid: number) {
  const qc = useQueryClient();
  const refreshBilling = () => qc.invalidateQueries({ queryKey: ["billing"] });
  return {
    create: useRmeMutation(kid, ["tindakan"], async (d: { layanan_id: number; qty: number; pelaksana_id?: number | null; catatan?: string | null }) => {
      const r = await api.post<Tindakan>(`/rme/kunjungan/${kid}/tindakan`, d);
      refreshBilling();
      return r;
    }),
    remove: useRmeMutation(kid, ["tindakan"], async ({ id, alasan }: { id: number; alasan: string }) => {
      const r = await apiDelete(`/rme/tindakan/${id}`, { alasan });
      refreshBilling();
      return r;
    }),
  };
}

/** DELETE dengan body JSON (alasan penghapusan data klinis). */
export function apiDelete<T = unknown>(path: string, body: unknown): Promise<T> {
  return api.delete<T>(path, body);
}
