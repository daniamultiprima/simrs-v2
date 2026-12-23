/**
 * Hook data LAPORAN PROGNAS (backend /api/v1/prognas — P1-16).
 *   sigizi : rekap register gizi buruk & stunting anak (gizi_kasus_anak)
 *   pkbrs  : pelayanan KB di RS per metode × jenis pelayanan (kia_kb)
 *   ppra   : kuantitas antibiotik DDD/100 hari rawat, AWaRe, persetujuan Reserve, Gyssens
 * Izin: prognas.lihat (lihat) · prognas.ekspor (unduh XLSX/CSV).
 */
"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { KeluaranGizi } from "@/features/gizi/api";

export type RekapGizi = {
  balita: number;
  gizi_buruk: number;
  gizi_buruk_komplikasi: number;
  gizi_kurang: number;
  stunting: number;
  sangat_pendek: number;
  rawat_inap: number;
  rawat_jalan: number;
  laki: number;
  perempuan: number;
};

export type Sigizi = {
  total: RekapGizi;
  per_umur: (RekapGizi & { key: string; label: string })[];
  keluaran: Record<KeluaranGizi, number>;
  pengukuran: number;
  kelompok_umur: { key: string; label: string }[];
};

export type KolomKb = "pasca_persalinan" | "pasca_keguguran" | "interval" | "total" | "komplikasi" | "kegagalan" | "efek_samping" | "drop_out";
export type BarisKb = { no: string; metode: string; induk?: boolean } & Record<KolomKb, number>;
export type Pkbrs = { rows: BarisKb[]; kolom: { key: KolomKb; label: string }[]; pelayanan_total: number; catatan_kb: number };

export type Aware = "ACCESS" | "WATCH" | "RESERVE" | "TANPA_KATEGORI";
export type ItemPpra = {
  barang_id: number;
  kode: string;
  nama: string;
  kekuatan: string | null;
  satuan: string | null;
  atc_kode: string | null;
  aware: Exclude<Aware, "TANPA_KATEGORI"> | null;
  ddd_who: string | null;
  qty: number;
  pasien: number;
  jumlah_ddd: number | null;
  ddd_per_100: number | null;
};
export type Ppra = {
  periode: { dari: string; sampai: string; unit_id: number | null };
  hari_rawat: number;
  pasien_antibiotik: number;
  total_ddd: number;
  ddd_per_100: number | null;
  aware: Record<Aware, { ddd: number; persen: number | null }>;
  target_access_persen: number;
  items: ItemPpra[];
  tidak_lengkap: { barang_id: number; nama: string; kurang: string[] }[];
  permintaan: { MENUNGGU: number; DISETUJUI: number; DITOLAK: number; DIBATALKAN: number; darurat: number };
  gyssens: { total: number; per_kategori: Record<string, number>; persen_tepat: number | null };
};

export type LaporanPrognas = { periode: { dari: string; sampai: string }; dibuat: string; sigizi: Sigizi; pkbrs: Pkbrs; ppra: Ppra };

export type JenisEkspor = "sigizi-register" | "sigizi-rekap" | "pkbrs" | "ppra";

export function usePrognas(p: { dari: string; sampai: string }, enabled = true) {
  return useQuery({
    queryKey: ["prognas", p],
    queryFn: ({ signal }) => api.get<LaporanPrognas>("/prognas", p, signal),
    placeholderData: keepPreviousData,
    enabled,
  });
}
