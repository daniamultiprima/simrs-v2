"use client";

/**
 * Hook data master ICD-10 & ICD-9-CM (backend: /master/icd, lihat backend/src/modules/master/icd.routes.js).
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type JenisIcd = "icd10" | "icd9cm";

export type IcdRow = {
  kode: string;
  nama: string;
  nama_en: string | null;
  aktif: number;
  validcode: number | null;
  im: number | null;
  nama_manual: number;
  sumber: string | null;
  versi: string | null;
  // ICD-10 saja
  bab?: string | null;
  accpdx?: "Y" | "N" | null;
  asterisk?: number | null;
  dagger?: number | null;
  jenis_kelamin?: "L" | "P" | null;
  umur_min_tahun?: number | null;
  umur_maks_tahun?: number | null;
  penyebab_luar?: number | null;
};

type Hitung = { total: number; aktif: number; berflag: number; nama_manual: number; per_sumber: { sumber: string; jumlah: number }[] };
export type IcdStatus = {
  icd10: Hitung & { asterisk: number; bukan_utama: number; im: number };
  icd9cm: Hitung;
  impor_terakhir: {
    id: number;
    jenis: JenisIcd;
    format: string;
    nama_file: string | null;
    sumber: string | null;
    versi: string | null;
    jumlah_baris: number;
    baru: number;
    diperbarui: number;
    dilewati: number;
    galat: number;
    created_at: string;
    pengguna_nama: string | null;
  }[];
  bawaan: { icd9cm: { versi: string; jumlah: number; lisensi: string } | null; icd10: null };
  bpjs_aktif: boolean;
};

/** Hasil preview / commit impor (bentuk sama). */
export type HasilImpor = {
  mode: "preview" | "commit";
  impor_id?: number;
  jenis: JenisIcd;
  format: string;
  pemisah: string | null;
  header: string[] | null;
  pemetaan: Record<string, number>;
  sistem: { dipakai: string | null; tersedia: Record<string, number> };
  bahasa: "id" | "en";
  timpa_nama: boolean;
  sumber: string;
  versi: string | null;
  jumlah_baris: number;
  valid: number;
  baru: number;
  diperbarui: number;
  nama_dipertahankan: number;
  nama_dipotong: number;
  dilewati: number;
  duplikat: number;
  galat: number;
  daftar_galat: { baris: number; pesan: string }[];
  contoh: (Partial<IcdRow> & { kode: string; nama: string; ada: boolean })[];
  per_kata_kunci?: { kata_kunci: string; jumlah: number; pesan?: string }[];
};

export const icdKeys = {
  all: ["master-icd"] as const,
  status: () => ["master-icd", "status"] as const,
  list: (jenis: JenisIcd, params: Record<string, unknown>) => ["master-icd", jenis, params] as const,
};

export function useIcdStatus() {
  return useQuery({ queryKey: icdKeys.status(), queryFn: () => api.get<IcdStatus>("/master/icd/status") });
}

export function useIcdList(jenis: JenisIcd, params: Record<string, string | number | undefined>) {
  return useQuery({
    queryKey: icdKeys.list(jenis, params),
    queryFn: ({ signal }) => api.list<IcdRow>(`/master/icd/${jenis}`, params, signal),
    placeholderData: keepPreviousData,
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: icdKeys.all });
    qc.invalidateQueries({ queryKey: ["combobox"] });
  };
}

export function useIcdSave(jenis: JenisIcd) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ kode, data }: { kode?: string; data: Record<string, unknown> }) =>
      kode ? api.patch<IcdRow>(`/master/icd/${jenis}/${encodeURIComponent(kode)}`, data) : api.post<IcdRow>(`/master/icd/${jenis}`, data),
    onSuccess: invalidate,
  });
}

/** Payload impor: berkas (multipart) atau JSON. Preview & commit memakai payload yang sama. */
export type ImporPayload = {
  jenis: JenisIcd;
  format: "auto" | "csv" | "eklaim" | "cms" | "bawaan";
  file?: File | null;
  sistem?: string;
  bahasa?: "" | "id" | "en";
  timpa_nama?: boolean;
  kolom?: Record<string, string>;
};

export function useIcdImpor() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ payload, mode }: { payload: ImporPayload; mode: "preview" | "commit" }) => {
      const { file, kolom, bahasa, sistem, ...rest } = payload;
      const extra = { ...(bahasa ? { bahasa } : {}), ...(sistem ? { sistem } : {}) };
      const kolomBersih = Object.fromEntries(Object.entries(kolom ?? {}).filter(([, v]) => v !== ""));
      if (file) {
        const fd = new FormData();
        for (const [k, v] of Object.entries({ ...rest, ...extra, mode })) fd.append(k, String(v));
        if (Object.keys(kolomBersih).length) fd.append("kolom", JSON.stringify(kolomBersih));
        fd.append("file", file);
        return api.upload<HasilImpor>("/master/icd/import", fd);
      }
      return api.post<HasilImpor>("/master/icd/import", { ...rest, ...extra, mode, ...(Object.keys(kolomBersih).length ? { kolom: kolomBersih } : {}) });
    },
    onSuccess: (r) => {
      if (r.mode === "commit") invalidate();
    },
  });
}

export function useIcdSyncBpjs() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: { kata_kunci: string[]; mode: "preview" | "commit"; timpa_nama?: boolean }) => api.post<HasilImpor>("/master/icd/sync-bpjs", body),
    onSuccess: (r) => {
      if (r.mode === "commit") invalidate();
    },
  });
}
