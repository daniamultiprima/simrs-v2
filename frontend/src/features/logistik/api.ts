/**
 * Data & tipe modul LOGISTIK & PENGADAAN (PR, PO, penerimaan, retur, permintaan unit, gudang).
 */
"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Option } from "@/lib/types";

export const logKeys = { all: ["logistik"] as const };

export type StatusPR = "DRAFT" | "DIAJUKAN" | "DISETUJUI" | "DITOLAK" | "DIPROSES" | "SELESAI" | "BATAL";
export type StatusPO = "DRAFT" | "DITERBITKAN" | "SEBAGIAN" | "SELESAI" | "BATAL";
export type StatusPermintaanUnit = "DRAFT" | "DIAJUKAN" | "DISETUJUI" | "DITOLAK" | "DIDISTRIBUSI" | "DITERIMA" | "BATAL";

export type Pemasok = {
  id: number;
  kode: string;
  nama: string;
  kategori: "PBF_OBAT" | "PBF_ALKES" | "UMUM" | "JASA";
  npwp: string | null;
  alamat: string | null;
  kota: string | null;
  telepon: string | null;
  email: string | null;
  kontak_nama: string | null;
  bank_nama: string | null;
  bank_rekening: string | null;
  bank_atas_nama: string | null;
  termin_hari: number;
  no_izin: string | null;
  izin_berlaku: string | null;
  status_izin: "KEDALUWARSA" | "SEGERA" | "BERLAKU" | null;
  aktif: number;
};

export type BarangUmum = {
  id: number;
  kode: string;
  nama: string;
  jenis: "NON_MEDIS" | "LINEN" | "GIZI";
  kategori_umum: string | null;
  satuan: string;
  harga_beli: number;
  stok_minimum: number;
  lead_time_hari: number;
  kelas_ven: "V" | "E" | "N" | null;
  aktif: number;
  stok_total: number;
};

export type PRItem = { id: number; barang_id: number; kode: string; nama: string; satuan: string; jenis: string; qty: number; harga_perkiraan: number; qty_po: number; catatan: string | null };
export type PR = {
  id: number;
  no_pr: string;
  unit_id: number;
  gudang_id: number;
  unit_nama: string;
  gudang_nama: string;
  tanggal: string;
  dibutuhkan_tgl: string | null;
  justifikasi: string;
  status: StatusPR;
  created_by: number;
  pemohon_nama: string;
  pemutus_nama?: string | null;
  diputus_at?: string | null;
  catatan_putusan?: string | null;
  diajukan_at?: string | null;
  jumlah_item?: number;
  estimasi_total: number;
  items?: PRItem[];
  po?: { id: number; no_po: string; status: StatusPO; total: number }[];
};

export type POItem = { id: number; barang_id: number; kode: string; nama: string; satuan: string; jenis: string; qty: number; harga: number; diskon_persen: number; harga_net: number; subtotal: number; qty_diterima: number; qty_sisa: number; qty_retur: number };
export type PO = {
  id: number;
  no_po: string;
  pr_id: number | null;
  no_pr: string | null;
  pemasok_id: number;
  pemasok_nama: string;
  pemasok_kode?: string;
  pemasok_alamat?: string | null;
  pemasok_telepon?: string | null;
  pemasok_npwp?: string | null;
  gudang_id: number;
  gudang_nama: string;
  tanggal: string;
  tanggal_kirim: string | null;
  termin_hari: number;
  ppn_persen: number;
  subtotal: number;
  ppn: number;
  total: number;
  status: StatusPO;
  catatan: string | null;
  pembuat_nama?: string;
  penerbit_nama?: string | null;
  diterbitkan_at?: string | null;
  progres?: number;
  jumlah_item?: number;
  items?: POItem[];
  penerimaan?: { id: number; no_penerimaan: string; tanggal: string; total: number }[];
};

export type Penerimaan = {
  id: number;
  no_penerimaan: string;
  po_id: number;
  no_po: string;
  pemasok_nama: string;
  gudang_nama: string;
  tanggal: string;
  subtotal: number;
  ppn: number;
  total: number;
  no_faktur: string;
  tanggal_faktur?: string;
  jatuh_tempo: string;
  status_faktur: string;
  retur_total?: number;
  penerima_nama?: string;
  no_surat_jalan?: string | null;
  items?: { id: number; barang_id: number; kode: string; nama: string; satuan: string; no_batch: string; expired_at: string | null; qty: number; harga_net: number; subtotal: number; qty_retur: number; qty_bisa_retur: number }[];
  retur?: { id: number; no_retur: string; tanggal: string; total: number }[];
};

export type Faktur = { id: number; no_faktur: string; pemasok_nama: string; no_penerimaan: string; tanggal_faktur: string; jatuh_tempo: string; total: number; retur_total: number; dibayar: number; sisa: number; status: string; hari_ke_jatuh_tempo: number; status_cocok?: "BELUM" | "COCOK" | "SELISIH" | "DISETUJUI" };

export type Retur = { id: number; no_retur: string; no_penerimaan: string; pemasok_nama: string; tanggal: string; alasan: string; subtotal: number; ppn: number; total: number };

export type PermintaanUnitItem = { id: number; barang_id: number; kode: string; nama: string; satuan: string; qty_minta: number; qty_setuju: number | null; qty_kirim: number | null; qty_terima: number | null; stok_gudang: number; catatan: string | null };
export type PermintaanUnit = {
  id: number;
  no_permintaan: string;
  unit_peminta_id: number;
  gudang_id: number;
  unit_nama: string;
  gudang_nama: string;
  tanggal: string;
  keperluan: string | null;
  status: StatusPermintaanUnit;
  created_by: number;
  pemohon_nama: string;
  pemutus_nama?: string | null;
  catatan_putusan?: string | null;
  distributor_nama?: string | null;
  penerima_nama?: string | null;
  jumlah_item?: number;
  items?: PermintaanUnitItem[];
};

export type Persetujuan = { tipe: "PR" | "PERMINTAAN_UNIT"; id: number; nomor: string; tanggal: string; keterangan: string | null; unit_nama: string; pemohon_nama: string; diajukan_at: string; nilai: number | null };

export type RingkasanLogistik = {
  pr_menunggu: number;
  pr_siap_po: number;
  po_terbuka: number;
  po_nilai: number;
  faktur_lewat_tempo: number;
  faktur_minggu_ini: number;
  sisa_hutang: number;
  permintaan_unit_menunggu_setuju: number;
  permintaan_unit_menunggu_distribusi: number;
  stok_di_bawah_minimum: number;
  wo_terbuka: number;
  kalibrasi_jatuh_tempo: number;
};

/** Opsi gudang (unit GUDANG + FARMASI). */
export function useGudangOptions() {
  return useQuery({ queryKey: ["logistik", "gudang-options"], queryFn: () => api.get<(Option<number> & { jenis: string })[]>("/logistik/gudang/options"), staleTime: 10 * 60_000 });
}

/** Daftar berpaginasi generik untuk endpoint logistik. */
export function useLogList<T>(path: string, params: Record<string, string | number | boolean | undefined>, enabled = true) {
  return useQuery({
    queryKey: ["logistik", path, params],
    queryFn: ({ signal }) => api.list<T>(path, params, signal),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useLogDetail<T>(path: string | null) {
  return useQuery({ queryKey: ["logistik", "detail", path], queryFn: () => api.get<T>(path!), enabled: Boolean(path) });
}

/** Mutasi generik; menyegarkan semua data logistik setelah berhasil. */
export function useLogMutation<TBody = unknown, TRes = unknown>(method: "post" | "put" | "patch" | "delete", pathFn: (vars: TBody) => string, bodyFn?: (vars: TBody) => unknown) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: TBody) =>
      method === "delete" ? api.delete<TRes>(pathFn(vars), bodyFn?.(vars)) : api[method]<TRes>(pathFn(vars), bodyFn ? bodyFn(vars) : vars),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: logKeys.all });
      qc.invalidateQueries({ queryKey: ["alat"] });
    },
  });
}
