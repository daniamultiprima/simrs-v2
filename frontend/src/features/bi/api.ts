/**
 * Hook data Dashboard Direksi (BI) — backend /api/v1/bi (data mart harian, migrasi 664).
 */
"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type Periode = { dari: string; sampai: string };

export type IndikatorRI = { bor: number | null; alos: number | null; toi: number | null; bto: number | null; ndr: number | null; gdr: number | null };

export type Ringkasan = {
  periode: Periode & { hari: number };
  kunjungan: { RJ: number; IGD: number; RI: number; total: number; pasien_baru: number };
  rawat_inap: IndikatorRI & { pasien_keluar: number; hari_perawatan: number; lama_dirawat: number; mati: number; mati48: number; tt_rerata: number; hari_terhitung: number };
  keuangan: {
    pendapatan: number;
    penerimaan: number;
    klaim: { jumlah: number; tarif_rs: number; tarif_klaim: number; margin: number; margin_persen: number | null; indeks_cmi_proksi: number | null };
  } | null;
  data_mart: { dihitung_at: string; dari: string; sampai: string } | null;
};

export type TitikTren = { tanggal: string; RJ: number; IGD: number; RI: number; bor: number | null; pendapatan?: number; penerimaan?: number };

export type JenisRincian = "kunjungan" | "rawat_inap" | "pendapatan" | "penerimaan" | "klaim";
export type Dimensi = "UNIT" | "PENJAMIN" | "DPJP" | "GRUP";
export type BarisRincian = { id: number; kode: string; nama: string } & Record<string, number | string | null>;

export type UmurPiutang = {
  per_tanggal: string;
  kelompok: { key: string; label: string }[];
  rows: ({ nama: string; porsi: string; penjamin_id: number | null; dokumen: number; total: number } & Record<string, number | string | null>)[];
  total: Record<string, number>;
};

export type IndikatorKepatuhan = {
  kode: string;
  nama: string;
  dasar: string;
  target: number | null;
  pembilang: number | null;
  penyebut: number | null;
  persen: number | null;
  tersedia: boolean;
  tercapai: boolean | null;
  catatan: string | null;
};

const STALE = 5 * 60_000; // data mart diperbarui tiap 15 menit

export const useRingkasan = (p: Periode) => useQuery({ queryKey: ["bi", "ringkasan", p], queryFn: () => api.get<Ringkasan>("/bi/ringkasan", p), staleTime: STALE });
export const useTren = (p: Periode) => useQuery({ queryKey: ["bi", "tren", p], queryFn: () => api.get<TitikTren[]>("/bi/tren", p), staleTime: STALE });
export const useRincian = (p: Periode, jenis: JenisRincian, dimensi: Dimensi, enabled: boolean) =>
  useQuery({
    queryKey: ["bi", "rincian", p, jenis, dimensi],
    queryFn: () => api.get<{ jenis: JenisRincian; dimensi: Dimensi; rows: BarisRincian[] }>("/bi/rincian", { ...p, jenis, dimensi }),
    staleTime: STALE,
    enabled,
  });
export const usePiutang = (enabled: boolean) => useQuery({ queryKey: ["bi", "piutang"], queryFn: () => api.get<UmurPiutang>("/bi/piutang-umur"), staleTime: STALE, enabled });
export const useKepatuhan = (p: Periode, enabled: boolean) => useQuery({ queryKey: ["bi", "kepatuhan", p], queryFn: () => api.get<IndikatorKepatuhan[]>("/bi/kepatuhan", p), staleTime: STALE, enabled });
