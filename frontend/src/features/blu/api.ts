/**
 * Hook & tipe data KEUANGAN BLU/BLUD — laporan basis SAP & SP3B (backend modules/blu, /api/v1/blu).
 */
"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type Bentuk = "SWASTA" | "BLU" | "BLUD";
export type PengaturanBlu = {
  bentuk: Bentuk; nama_satker: string; kode_satker: string; kode_skpd: string; pemimpin_nama: string; pemimpin_nip: string;
  pejabat_keuangan_nama: string; pejabat_keuangan_nip: string; dasar_penetapan: string; pilihan?: Bentuk[];
};
export type PosSap = { id: number; kode: string; kode_resmi: string | null; nama: string; laporan: "LRA" | "LO" | "NERACA"; kelompok: string; urutan: number; bawaan: number; aktif: number; keterangan: string | null };
export type PosRingkas = { id: number; kode: string; nama: string; kode_resmi: string | null } | null;
export type BarisPemetaan = {
  akun_id: number; kode: string; nama: string; tipe: string; kategori: string; aktif: boolean; kas: boolean; sumber: "EKSPLISIT" | "BAWAAN";
  lra: PosRingkas; lo: PosRingkas; neraca: PosRingkas;
};
export type Rincian = { kode: string; nama: string; nilai?: number; masuk?: number; keluar?: number };
export type BarisPos = { pos_id: number; kode: string; kode_resmi: string | null; nama: string; nilai?: number; anggaran?: number; realisasi?: number; persen?: number | null; sisa?: number; masuk?: number; keluar?: number; rincian: Rincian[] };
export type Seksi = { kelompok: string; judul: string; baris: BarisPos[]; total?: number; total_anggaran?: number; total_realisasi?: number; persen?: number | null; total_masuk?: number; total_keluar?: number };

export type Lra = {
  dari: string; sampai: string; tahun_anggaran: number; anggaran: { id: number; versi: number; jenis: string; nama: string } | null; sections: Seksi[];
  total_pendapatan: { anggaran: number; realisasi: number; persen: number | null }; total_belanja: { anggaran: number; realisasi: number; persen: number | null };
  surplus_defisit: { anggaran: number; realisasi: number }; pembiayaan: { penerimaan: number; pengeluaran: number; neto: number }; silpa: number;
  non_anggaran: { masuk: number; keluar: number; neto: number }; kas_awal: number; kas_akhir: number;
  akun_lawan_tanpa_pos: { kode: string; nama: string; masuk: number; keluar: number }[]; anggaran_di_luar_lra: { akun_kode: string; akun_nama: string; unit_nama: string | null; nilai: number }[]; cocok: boolean;
};
export type Lo = { dari: string; sampai: string; sections: Seksi[]; surplus_operasional: number; surplus_sebelum_luar_biasa: number; surplus_lo: number; laba_sak: number; belum_dipetakan: { kode: string; nama: string; nilai: number }[]; cocok: boolean };
export type Neraca = { per: string; sections: Seksi[]; total_aset: number; total_kewajiban: number; total_ekuitas: number; total_kewajiban_ekuitas: number; seimbang: boolean; cocok_sak: boolean; belum_dipetakan: { kode: string; nama: string; nilai: number }[] };
export type BarisSederhana = { uraian: string; nilai: number; akhir?: boolean; subtotal?: boolean };
export type Lpe = { dari: string; sampai: string; baris: BarisSederhana[]; ekuitas_akhir_neraca: number; cocok: boolean };
export type Sal = { dari: string; sampai: string; baris: BarisSederhana[]; kas_akhir: number; cocok: boolean };
export type Lak = { dari: string; sampai: string; aktivitas: Record<"OPERASI" | "INVESTASI" | "PENDANAAN" | "TRANSITORIS", { baris: { uraian: string; kode_resmi: string | null; nilai: number }[]; total: number }>; kenaikan_kas: number; kas_awal: number; kas_akhir: number; cocok: boolean };
export type JenisLaporan = "lra" | "lo" | "neraca" | "lpe" | "lak" | "sal";
export type DataLaporan = Lra | Lo | Neraca | Lpe | Lak | Sal;

export const JUDUL_LAPORAN: Record<JenisLaporan | "calk", string> = {
  lra: "Laporan Realisasi Anggaran",
  lo: "Laporan Operasional",
  neraca: "Neraca",
  lpe: "Laporan Perubahan Ekuitas",
  lak: "Laporan Arus Kas",
  sal: "Laporan Perubahan Saldo Anggaran Lebih",
  calk: "Catatan atas Laporan Keuangan (Ringkas)",
};

export type BarisSp3b = { kelompok: string; kode: string; kode_resmi: string | null; nama: string; jumlah: number; masuk?: number; keluar?: number; rincian: Rincian[] };
export type Sp3b = {
  id: number; nomor: string; bentuk: Bentuk; dari: string; sampai: string; status: "DRAFT" | "DIAJUKAN" | "DISAHKAN" | "DIKEMBALIKAN" | "BATAL";
  ringkasan?: { rows: BarisSp3b[]; tanpa_kode_resmi: string[]; cocok: boolean };
  saldo_awal: number; total_pendapatan: number; total_belanja: number; pembiayaan_neto: number; non_anggaran_neto: number; saldo_akhir: number;
  sp2b_nomor: string | null; sp2b_tanggal: string | null; catatan: string | null; dibuat_nama: string | null; diajukan_nama: string | null; diputus_nama: string | null;
  dihitung_at: string; diajukan_at: string | null; diputus_at: string | null;
  berubah_sejak_dihitung?: string[]; terkini?: { total_pendapatan: number; total_belanja: number; pembiayaan_neto: number; saldo_akhir: number } | null;
};

export type Calk = {
  tahun: number; sampai: string; bentuk: PengaturanBlu; rs: { nama: string; alamat: string; kota: string };
  isi: Record<"informasi_umum" | "kebijakan_keuangan" | "kebijakan_akuntansi" | "penjelasan_pos" | "pengungkapan_lain", string>;
  tersimpan: boolean; updated_at: string | null;
  angka: { pendapatan: Lra["total_pendapatan"]; belanja: Lra["total_belanja"]; surplus_lra: Lra["surplus_defisit"]; pembiayaan: Lra["pembiayaan"]; silpa: number; surplus_lo: number; total_aset: number; total_kewajiban: number; total_ekuitas: number; kas_awal: number; kas_akhir: number };
  lra: Seksi[]; lo: Seksi[]; neraca: Seksi[];
  kecocokan: Record<string, boolean>;
};

export const bluKeys = { all: ["blu"] as const };

export function useBlu<T>(path: string, params?: Record<string, string | number | undefined | null>, opts: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ["blu", path, params ?? {}],
    queryFn: ({ signal }) => api.get<T>(`/blu${path}`, params, signal),
    placeholderData: keepPreviousData,
    enabled: opts.enabled ?? true,
    retry: false,
  });
}

/** Mutasi /blu; sukses → segarkan seluruh cache blu (& anggaran untuk LRA). */
export function useBluAksi<TRes = unknown>() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "put" | "patch" | "delete"; path: string; body?: unknown }) =>
      method === "delete" ? api.delete<TRes>(`/blu${path}`) : api[method]<TRes>(`/blu${path}`, body ?? {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: bluKeys.all }),
  });
}
