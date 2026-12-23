/** Hook & tipe data ANGGARAN / RKAP / RBA (backend modules/anggaran, /api/v1/anggaran). */
"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type StatusAnggaran = "DRAFT" | "DIAJUKAN" | "DIVERIFIKASI" | "DISETUJUI" | "DITOLAK" | "DIGANTI";
export type AnggaranRingkas = { id: number; tahun: number; versi: number; jenis: "RKAP" | "RBA"; nama: string; status: StatusAnggaran; ambang_batas_persen: number | null; dasar_id: number | null; created_at: string; disetujui_at: string | null; dibuat_nama: string | null; jumlah_baris: number; total_pendapatan: number; total_belanja: number };
export type BarisAnggaran = {
  id: number; akun_id: number; akun_kode: string; akun_nama: string; akun_tipe: string; unit_id: number | null; unit_nama: string | null; uraian: string | null;
  volume: number | null; satuan: string | null; harga_satuan: number | null; prakiraan_maju: number | null; bulan: number[]; total: number; kelompok: "PENDAPATAN" | "BELANJA" | "MODAL";
};
export type Pergeseran = { id: number; dari_baris_id: number; ke_baris_id: number; dari_label: string; ke_label: string; bulan: number; nilai: number; alasan: string; status: "DIAJUKAN" | "DISETUJUI" | "DITOLAK"; diajukan_nama: string | null; diajukan_oleh: number; diputus_nama: string | null; diajukan_at: string; catatan: string | null };
export type AnggaranDetail = AnggaranRingkas & {
  dasar_versi: number | null; alasan_revisi: string | null; catatan: string | null; catatan_review: string | null; dibuat_oleh: number; diajukan_oleh: number | null; diverifikasi_oleh: number | null;
  diajukan_nama: string | null; diverifikasi_nama: string | null; disetujui_nama: string | null;
  baris: BarisAnggaran[]; pergeseran: Pergeseran[]; riwayat: { id: number; aksi: string; dari_status: string | null; ke_status: string | null; catatan: string | null; pengguna_nama: string | null; created_at: string }[];
  total: { pendapatan: number; belanja: number; modal: number };
};
export type BarisRealisasi = {
  id: number; akun_kode: string; akun_nama: string; unit_nama: string | null; uraian: string | null; kelompok: string; anggaran: number; anggaran_sd: number; realisasi: number; sisa: number;
  serapan_persen: number | null; capaian_sd_persen: number | null; anggaran_bulan: number[]; realisasi_bulan: number[]; status: "NORMAL" | "MENDEKATI" | "MELAMPAUI" | "MELAMPAUI_AMBANG" | "TERCAPAI";
};
export type Realisasi = {
  anggaran: { id: number; tahun: number; versi: number; jenis: string; nama: string; status: string }; tahun: number; sampai: string; bulan_sd: number; ambang_batas_persen: number | null;
  baris: BarisRealisasi[]; tidak_dianggarkan: { akun_id: number; kode: string; nama: string; unit_nama: string | null; kelompok: string; nilai: number }[];
  ringkasan: Record<"PENDAPATAN" | "BELANJA" | "MODAL", { anggaran: number; realisasi: number; tidak_dianggarkan: number; serapan_persen: number | null; buku_besar: number | null }>;
  cocok_buku_besar: boolean | null;
};
export type PeringatanAnggaran = { status: "MENDEKATI" | "MELAMPAUI" | "MELAMPAUI_AMBANG" | "TIDAK_DIANGGARKAN"; akun_kode: string; akun_nama: string; unit_nama: string | null; transaksi: number; anggaran: number; realisasi: number | null; sisa: number | null; pesan: string };
export type Rba = {
  anggaran: { id: number; tahun: number; versi: number; jenis: string; nama: string; status: string; ambang_batas_persen: number | null; disetujui_at: string | null; disetujui_nama: string | null };
  bentuk: { bentuk: string; nama_satker: string; kode_satker: string; kode_skpd: string; pemimpin_nama: string; pemimpin_nip: string; pejabat_keuangan_nama: string; pejabat_keuangan_nip: string };
  ringkasan: { pendapatan: number; belanja_operasi: number; belanja_modal: number; surplus_defisit: number; pembiayaan: number };
  kelompok: { kelompok: string; judul: string; total: number; total_maju: number; pos: { kode: string; kode_resmi: string | null; nama: string; jumlah: number; prakiraan_maju: number; rincian: { akun_kode: string; akun_nama: string; unit_nama: string | null; uraian: string | null; volume: number | null; satuan: string | null; harga_satuan: number | null; jumlah: number; prakiraan_maju: number | null }[] }[] }[];
  di_luar_rba: { akun_kode: string; akun_nama: string; unit_nama: string | null; jumlah: number }[];
};

export function useAnggaran<T>(path: string, params?: Record<string, string | number | undefined | null>, opts: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ["anggaran", path, params ?? {}],
    queryFn: ({ signal }) => api.get<T>(`/anggaran${path}`, params, signal),
    placeholderData: keepPreviousData,
    enabled: opts.enabled ?? true,
    retry: false,
  });
}

export function useAnggaranAksi<TRes = unknown>() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "put" | "patch" | "delete"; path: string; body?: unknown }) =>
      method === "delete" ? api.delete<TRes>(`/anggaran${path}`) : api[method]<TRes>(`/anggaran${path}`, body ?? {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["anggaran"] });
      qc.invalidateQueries({ queryKey: ["blu"] });
    },
  });
}
