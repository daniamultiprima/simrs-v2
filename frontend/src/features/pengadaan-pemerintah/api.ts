/**
 * API PENGADAAN & ASET PEMERINTAH (N3-19) — /api/v1/logistik/pemerintah
 *  - INAPROC / e-Katalog v6: profil pemetaan kolom, pemetaan produk & penyedia, pratinjau & proses berkas → PO.
 *  - BMN (SAKTI / SIMAK-BMN): data BMN per aset, mutasi, kode transaksi, ekspor & impor pemetaan.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

export const BASE = "/logistik/pemerintah";

// ---- INAPROC ---------------------------------------------------------------------
export type KolomInaproc = { key: string; label: string; wajib: boolean };
export type ProfilInaproc = { id: number; nama: string; kolom: Record<string, string[]>; bawaan: boolean; catatan: string | null; updated_at: string };
export type PetaProduk = {
  id: number;
  kode_produk: string;
  penyedia_kunci: string;
  barang_id: number;
  barang_kode: string;
  barang_nama: string;
  barang_satuan: string;
  faktor: number;
  nama_produk: string | null;
  catatan: string | null;
};
export type PetaPenyedia = { id: number; penyedia_kunci: string; penyedia_nama: string; pemasok_id: number; pemasok_kode: string; pemasok_nama: string };

export type StatusBaris = "TERPETAKAN" | "BELUM_TERPETAKAN" | "GALAT";
export type StatusPaket = "SIAP" | "GALAT" | "SUDAH_DIIMPOR";
export type BarisPratinjau = {
  baris: number;
  no_paket: string;
  penyedia: string;
  kode_produk: string;
  nama_produk: string | null;
  satuan: string | null;
  qty: number | null;
  harga_satuan: number | null;
  barang: { id: number; kode: string; nama: string; satuan: string; faktor: number } | null;
  qty_barang: number | null;
  harga_barang: number | null;
  status: StatusBaris;
  galat: string[];
  peringatan: string[];
};
export type PaketPratinjau = {
  no_paket: string;
  penyedia: string | null;
  pemasok: { id: number; nama: string } | null;
  tanggal: string | null;
  jumlah_baris: number;
  total_katalog: number;
  ongkir: number;
  items: { barang_id: number; kode: string; nama: string; satuan: string; qty: number; harga: number; baris: number[] }[];
  perkiraan_po: { subtotal: number; ppn: number; total: number };
  status: StatusPaket;
  galat: string[];
  sudah: { po_id: number | null; no_po: string | null; po_status: string | null } | null;
};
export type Pratinjau = {
  nama_berkas: string;
  format: string;
  baris_header: number;
  kolom: Record<string, string | null>;
  profil: { id: number; nama: string };
  ppn_persen: number;
  harga_termasuk_ppn: boolean;
  total_baris: number;
  terpetakan: number;
  belum_terpetakan: number;
  bergalat: number;
  paket: PaketPratinjau[];
  baris: BarisPratinjau[];
  baris_terpotong: boolean;
};
export type HasilProses = {
  impor_id: number;
  nama_berkas: string;
  jumlah_paket: number;
  berhasil: number;
  gagal: number;
  hasil: { no_paket: string; status: "BERHASIL" | "GAGAL"; po_id?: number; no_po?: string; pesan?: string; total_katalog?: number; total_po?: number }[];
};
export type RiwayatPaket = {
  id: number;
  no_paket: string;
  penyedia_nama: string | null;
  tanggal_paket: string | null;
  jumlah_baris: number;
  total_katalog: number;
  ongkir: number;
  created_at: string;
  po_id: number;
  no_po: string;
  po_status: string;
  po_total: number;
  pemasok_nama: string;
  diimpor_oleh: string | null;
};

export const STATUS_BARIS: Record<StatusBaris, { label: string; tone: Tone }> = {
  TERPETAKAN: { label: "Terpetakan", tone: "success" },
  BELUM_TERPETAKAN: { label: "Belum dipetakan", tone: "warning" },
  GALAT: { label: "Galat", tone: "danger" },
};
export const STATUS_PAKET: Record<StatusPaket, { label: string; tone: Tone }> = {
  SIAP: { label: "Siap dibuat PO", tone: "success" },
  GALAT: { label: "Belum siap", tone: "danger" },
  SUDAH_DIIMPOR: { label: "Sudah diimpor", tone: "neutral" },
};

// ---- BMN -------------------------------------------------------------------------
export type Kondisi = "B" | "RR" | "RB";
export const KONDISI: Record<Kondisi, { label: string; tone: Tone }> = {
  B: { label: "Baik", tone: "success" },
  RR: { label: "Rusak ringan", tone: "warning" },
  RB: { label: "Rusak berat", tone: "danger" },
};
export type AsetBmn = {
  aset_id: number;
  aset_kode: string;
  nama: string;
  kelompok: string;
  tanggal_perolehan: string;
  harga_perolehan: number;
  status: "AKTIF" | "DILEPAS";
  tanggal_pelepasan: string | null;
  merk: string | null;
  no_seri: string | null;
  aset_lokasi: string | null;
  unit_nama: string | null;
  bmn_id: number | null;
  kode_barang: string | null;
  nup: number | null;
  kondisi: Kondisi | null;
  kode_lokasi: string | null;
  ruang: string | null;
  merk_tipe: string | null;
  keterangan: string | null;
};
export type JenisMutasi = "SALDO_AWAL" | "PEROLEHAN" | "PINDAH_LOKASI" | "UBAH_KONDISI" | "KOREKSI_NILAI" | "PENGHAPUSAN";
export type MutasiBmn = {
  id?: number;
  jenis: JenisMutasi;
  tanggal: string;
  nilai: number | null;
  kondisi_lama?: Kondisi | null;
  kondisi_baru?: Kondisi | null;
  lokasi_lama?: string | null;
  ruang_lama?: string | null;
  lokasi_baru?: string | null;
  ruang_baru?: string | null;
  no_dokumen?: string | null;
  keterangan?: string | null;
  dicatat_oleh?: string | null;
  turunan: boolean;
  boleh_hapus?: boolean;
};
export type DetailAsetBmn = AsetBmn & { peringatan: string | null; mutasi: MutasiBmn[] };
export type KodeTransaksi = { jenis: JenisMutasi; kode: string; uraian: string; updated_at: string };

export const JENIS_MUTASI: Record<JenisMutasi, string> = {
  SALDO_AWAL: "Saldo awal",
  PEROLEHAN: "Perolehan",
  PINDAH_LOKASI: "Pindah ruang / lokasi",
  UBAH_KONDISI: "Ubah kondisi",
  KOREKSI_NILAI: "Koreksi nilai",
  PENGHAPUSAN: "Penghapusan",
};
export const KELOMPOK_ASET: Record<string, string> = {
  TANAH: "Tanah",
  GEDUNG: "Gedung & bangunan",
  ALAT_MEDIS: "Alat medis",
  ALAT_NON_MEDIS: "Alat non-medis",
  KENDARAAN: "Kendaraan",
  INVENTARIS: "Inventaris",
  TAKBERWUJUD: "Aset tak berwujud",
};

/** Format kode barang BMN 10 digit → "3.05.01.04.001" (null bila belum lengkap/salah). */
export function formatKodeBarang(s: string) {
  const d = s.replace(/\D/g, "");
  if (d.length !== 10 || d[0] < "1" || d[0] > "8") return null;
  return `${d[0]}.${d.slice(1, 3)}.${d.slice(3, 5)}.${d.slice(5, 7)}.${d.slice(7)}`;
}

// ---- Hooks ----------------------------------------------------------------------
export const ppKeys = { all: ["pengadaan-pemerintah"] as const };

export function usePPList<T>(path: string, params: Record<string, string | number | undefined>, enabled = true) {
  return useQuery({
    queryKey: [...ppKeys.all, path, params],
    queryFn: ({ signal }) => api.list<T>(`${BASE}${path}`, params, signal),
    placeholderData: keepPreviousData,
    enabled,
  });
}
export function usePPGet<T>(path: string, enabled = true) {
  return useQuery({ queryKey: [...ppKeys.all, path], queryFn: ({ signal }) => api.get<T>(`${BASE}${path}`, undefined, signal), enabled });
}

/** Mutasi JSON umum; menyegarkan semua query modul ini. */
export function usePPAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "put" | "patch" | "delete"; path: string; body?: unknown }) =>
      method === "delete" ? api.delete<unknown>(`${BASE}${path}`) : api[method]<unknown>(`${BASE}${path}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ppKeys.all }),
  });
}
