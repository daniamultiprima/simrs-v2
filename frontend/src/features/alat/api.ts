/**
 * Data & tipe modul ASET & PEMELIHARAAN ALAT.
 */
"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type StatusAlat = "BAIK" | "RUSAK_RINGAN" | "RUSAK_BERAT" | "DIPERBAIKI" | "DIHAPUS";
export type StatusKalibrasi = "TIDAK_WAJIB" | "BELUM" | "TIDAK_LAIK" | "KEDALUWARSA" | "SEGERA" | "BERLAKU";
export type StatusPM = "TIDAK_TERJADWAL" | "TERLAMBAT" | "SEGERA" | "TERJADWAL";

export type Alat = {
  id: number;
  kode: string;
  nama: string;
  kategori: "ALKES" | "NON_MEDIS" | "IT" | "KENDARAAN" | "LAINNYA";
  merk: string | null;
  tipe: string | null;
  no_seri: string | null;
  no_izin_edar: string | null;
  kelas_risiko: "A" | "B" | "C" | "D" | null;
  unit_id: number | null;
  unit_nama: string | null;
  tanggal_perolehan: string | null;
  nilai_perolehan: number;
  sumber_perolehan: string;
  pemasok_id: number | null;
  pemasok_nama: string | null;
  garansi_sampai: string | null;
  status: StatusAlat;
  interval_pemeliharaan_hari: number | null;
  wajib_kalibrasi: number;
  interval_kalibrasi_bulan: number;
  catatan: string | null;
  wo_terbuka: number;
  kalibrasi: { status: StatusKalibrasi; sisa_hari: number | null; berlaku_sampai: string | null };
  pemeliharaan: { status: StatusPM; jadwal: string | null; sisa_hari: number | null };
  riwayat?: {
    pemeliharaan: { id: number; jenis: string; tanggal: string; pelaksana: string; hasil: string; catatan: string | null; dicatat_oleh: string | null }[];
    kalibrasi: { id: number; tanggal: string; lembaga: string; no_sertifikat: string | null; berlaku_sampai: string; hasil: string; biaya: number; catatan: string | null; sertifikat_id: number | null; sertifikat_mime?: string | null }[];
    perbaikan: WorkOrder[];
  };
};

export type WorkOrder = {
  id: number;
  no_wo: string;
  alat_id: number;
  alat_kode?: string;
  alat_nama?: string;
  unit_nama?: string | null;
  keluhan: string;
  prioritas: "RENDAH" | "SEDANG" | "TINGGI" | "DARURAT";
  status: "DILAPORKAN" | "DIKERJAKAN" | "MENUNGGU_SUKU_CADANG" | "SELESAI" | "TIDAK_BISA_DIPERBAIKI";
  pelapor_nama: string;
  dilaporkan_at: string;
  teknisi: string | null;
  mulai_at: string | null;
  selesai_at: string | null;
  tindakan: string | null;
  biaya: number;
  downtime_menit: number | null;
};

export type RingkasanAlat = { total: number; baik: number; rusak: number; diperbaiki: number; kalibrasi_segera: number; kalibrasi_kedaluwarsa: number; pemeliharaan_jatuh_tempo: number; wo_terbuka: number; nilai_perolehan: number };

export function useAlatList(params: Record<string, string | number | undefined>) {
  return useQuery({ queryKey: ["alat", "list", params], queryFn: ({ signal }) => api.list<Alat>("/alat", params, signal), placeholderData: keepPreviousData });
}

export function useAlat(id: number | null) {
  return useQuery({ queryKey: ["alat", "detail", id], queryFn: () => api.get<Alat>(`/alat/${id}`), enabled: Boolean(id) });
}

export function useAlatMutation<TVars>(method: "post" | "patch" | "delete", pathFn: (v: TVars) => string, bodyFn: (v: TVars) => unknown) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: TVars) => (method === "delete" ? api.delete(pathFn(v), bodyFn(v)) : api[method](pathFn(v), bodyFn(v))),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["alat"] });
      qc.invalidateQueries({ queryKey: ["logistik", "ringkasan"] });
    },
  });
}
