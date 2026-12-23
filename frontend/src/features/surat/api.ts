"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { FormSection } from "@/lib/types";

export type JenisSurat = { kode: string; nama: string; judul: string; kode_nomor: string; icon: string; sections: FormSection[] };

export type SuratRow = {
  id: number;
  no_surat: string;
  jenis: string;
  jenis_nama: string;
  tanggal: string;
  pasien_id: number;
  kunjungan_id: number | null;
  dokter_id: number;
  no_rm: string;
  pasien_nama: string;
  jenis_kelamin: "L" | "P";
  dokter_nama: string;
  created_at: string;
  created_by: number | null;
};

export type SuratDetail = SuratRow & {
  data: Record<string, unknown>;
  nik: string | null;
  tempat_lahir: string | null;
  tanggal_lahir: string;
  alamat: string | null;
  pekerjaan_nama: string | null;
  pekerjaan: string | null;
  no_sip: string | null;
  ttd_path: string | null;
  spesialisasi: string | null;
  no_registrasi: string | null;
  waktu_daftar: string | null;
  unit_nama: string | null;
  umur: { tahun: number; bulan: number; hari: number; teks: string };
  judul: string;
  sections: FormSection[];
};

export function useJenisSurat() {
  return useQuery({ queryKey: ["surat", "jenis"], queryFn: () => api.get<JenisSurat[]>("/surat/jenis"), staleTime: Infinity });
}

export function useSuratList(params: Record<string, string | number | undefined>) {
  return useQuery({
    queryKey: ["surat", "list", params],
    queryFn: ({ signal }) => api.list<SuratRow>("/surat", params, signal),
    placeholderData: keepPreviousData,
  });
}

export function useSurat(id: number) {
  return useQuery({ queryKey: ["surat", "detail", id], queryFn: () => api.get<SuratDetail>(`/surat/${id}`) });
}

export function useCreateSurat() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { jenis: string; pasien_id: number; kunjungan_id?: number | null; dokter_id: number; tanggal: string; data: Record<string, unknown> }) =>
      api.post<{ id: number; no_surat: string }>("/surat", body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["surat", "list"] }),
  });
}

export function useDeleteSurat() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, alasan }: { id: number; alasan: string }) => api.delete(`/surat/${id}?alasan=${encodeURIComponent(alasan)}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["surat", "list"] }),
  });
}
