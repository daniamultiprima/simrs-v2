/**
 * HOOK DATA KUNJUNGAN — dipakai bersama oleh pendaftaran, worklist RJ/IGD/RI,
 * ruang kerja RME, kasir, dsb.
 *
 *   const { data } = useKunjunganList({ jenis: "RJ", unit_id: 3 });
 *   const { data: k } = useKunjungan(id);
 *   const mulai = useMulaiKunjungan();  mulai.mutate(id);
 *
 * Semua mutasi otomatis menyegarkan cache daftar & detail kunjungan.
 */
"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { ID, JenisKunjungan, Kunjungan, StatusKunjungan, Umur } from "@/lib/types";

/** Detail kunjungan (GET /kunjungan/:id) — Kunjungan + data pasien tambahan. */
export type KunjunganDetail = Kunjungan & {
  unit_jenis?: string;
  nik: string | null;
  no_bpjs: string | null;
  no_hp: string | null;
  alamat: string | null;
  tempat_lahir: string | null;
  golongan_darah: string | null;
  rhesus: string | null;
  nama_ibu: string | null;
  perujuk: string | null;
  catatan: string | null;
  alasan_batal: string | null;
  antrean_id: ID | null;
  kelas_hak_nama: string | null;
  asal_no_registrasi: string | null;
  asal_jenis: JenisKunjungan | null;
  cara_masuk_nama: string | null;
  cara_pulang_nama: string | null;
  keadaan_pulang_nama: string | null;
  pendaftar_nama: string | null;
  umur: Umur;
};

export type KunjunganListParams = {
  q?: string;
  page?: number;
  limit?: number;
  tanggal?: string;
  tanggal_akhir?: string;
  /** true = semua kunjungan yang belum selesai, tanpa batas tanggal */
  aktif?: boolean;
  jenis?: JenisKunjungan;
  unit_id?: ID;
  dokter_id?: ID;
  penjamin_id?: ID;
  pasien_id?: ID;
  /** Bisa lebih dari satu: "MENUNGGU,DILAYANI" */
  status?: string;
  sort?: "waktu" | "nama" | "no_registrasi";
  dir?: "asc" | "desc";
};

export type RingkasanHariIni = {
  tanggal: string;
  total: number;
  per_jenis: Record<JenisKunjungan, number>;
  per_status: Partial<Record<StatusKunjungan, number>>;
};

export type DaftarKunjunganInput = {
  pasien_id?: ID;
  pasien_baru?: Record<string, unknown>;
  jenis: JenisKunjungan;
  unit_id: ID;
  dokter_id?: ID | null;
  penjamin_id: ID;
  cara_masuk?: string;
  perujuk?: string | null;
  no_rujukan?: string | null;
  no_kartu?: string | null;
  no_sep?: string | null;
  keluhan_utama?: string | null;
  catatan?: string | null;
  antrean_id?: ID | null;
  is_prioritas?: boolean;
  abaikan_kuota?: boolean;
};

export type PulangInput = {
  cara_pulang: string;
  keadaan_pulang?: string | null;
  waktu_selesai?: string;
  catatan?: string | null;
  kontrol_tanggal?: string | null;
};

export const kunjunganKeys = {
  all: ["kunjungan"] as const,
  list: (p: KunjunganListParams) => ["kunjungan", "list", p] as const,
  detail: (id: ID) => ["kunjungan", "detail", id] as const,
  ringkasan: ["kunjungan", "ringkasan"] as const,
};

export function useKunjunganList(params: KunjunganListParams, opts: { refetchInterval?: number; enabled?: boolean } = {}) {
  return useQuery({
    queryKey: kunjunganKeys.list(params),
    queryFn: ({ signal }) => api.list<Kunjungan>("/kunjungan", params, signal),
    placeholderData: keepPreviousData,
    refetchInterval: opts.refetchInterval,
    enabled: opts.enabled ?? true,
  });
}

export function useKunjungan(id: ID | null | undefined) {
  return useQuery({
    queryKey: kunjunganKeys.detail(id ?? 0),
    queryFn: ({ signal }) => api.get<KunjunganDetail>(`/kunjungan/${id}`, undefined, signal),
    enabled: Boolean(id),
  });
}

/** Ringkasan per jenis & status; `tanggal` (YYYY-MM-DD) kosong = hari ini. */
export function useRingkasanHariIni(refetchInterval = 60_000, tanggal?: string) {
  return useQuery({
    queryKey: tanggal ? [...kunjunganKeys.ringkasan, tanggal] : kunjunganKeys.ringkasan,
    queryFn: ({ signal }) => api.get<RingkasanHariIni>("/kunjungan/ringkasan-hari-ini", tanggal ? { tanggal } : undefined, signal),
    refetchInterval,
  });
}

/** Segarkan semua cache yang terkait kunjungan setelah perubahan. */
function useInvalidate() {
  const qc = useQueryClient();
  return (k?: KunjunganDetail) => {
    qc.invalidateQueries({ queryKey: kunjunganKeys.all });
    qc.invalidateQueries({ queryKey: ["antrean"] });
    if (k) qc.setQueryData(kunjunganKeys.detail(k.id), k);
  };
}

export function useDaftarKunjungan() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (data: DaftarKunjunganInput) =>
      api.post<KunjunganDetail & { antrean: { id: ID; kode: string; unit_nama: string | null } | null }>("/kunjungan", data),
    onSuccess: (k) => invalidate(k),
  });
}

export function useUbahKunjungan() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, data }: { id: ID; data: Partial<DaftarKunjunganInput> }) => api.patch<KunjunganDetail>(`/kunjungan/${id}`, data),
    onSuccess: (k) => invalidate(k),
  });
}

export function useMulaiKunjungan() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: ID) => api.post<KunjunganDetail>(`/kunjungan/${id}/mulai`),
    onSuccess: (k) => invalidate(k),
  });
}

export function usePulangKunjungan() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, data }: { id: ID; data: PulangInput }) => api.post<KunjunganDetail>(`/kunjungan/${id}/pulang`, data),
    onSuccess: (k) => invalidate(k),
  });
}

export function useBatalKunjungan() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, alasan }: { id: ID; alasan: string }) => api.post<KunjunganDetail>(`/kunjungan/${id}/batal`, { alasan }),
    onSuccess: (k) => invalidate(k),
  });
}

/** Label jenis kunjungan. */
export const JENIS_KUNJUNGAN_LABEL: Record<JenisKunjungan, string> = { RJ: "Rawat Jalan", IGD: "Gawat Darurat", RI: "Rawat Inap" };
