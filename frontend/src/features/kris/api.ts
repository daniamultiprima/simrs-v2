"use client";

/**
 * API KEPATUHAN KRIS & SARANA TEMPAT TIDUR — /api/v1/kris (backlog P1-07).
 * KRIS = atribut kamar (bukan kelas tarif): 12 kriteria Perpres 59/2024 Ps. 46A, kapasitas,
 * pembagian ruang, isolasi, alokasi TT JKN, dan skor sarana TT vs target.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

export type StatusKris = "BELUM_DINILAI" | "MEMENUHI" | "BELUM_MEMENUHI" | "DIKECUALIKAN";
export type JenisIsolasi = "AIRBORNE" | "DROPLET" | "KONTAK" | "IMUNOKOMPROMI";

export type Kriteria = { kode: string; label: string; detail: string; bukti: string; cekData?: string };
export type KriteriaInfo = { kriteria: Kriteria[]; maks_tt: number; dikecualikan: { jenis: string; label: string; alasan: string }[] };

export type KamarKris = {
  id: number;
  kode: string;
  nama: string;
  unit_id: number;
  unit_nama: string;
  unit_jenis: string;
  unit_jenis_label: string;
  kelas_id: number;
  kelas_kode: string;
  kelas_nama: string;
  is_isolasi: number;
  jenis_isolasi: JenisIsolasi | null;
  tekanan_negatif: number;
  kris_peruntukan: number;
  kris_status: StatusKris;
  kris_status_efektif: StatusKris;
  kris_skor: number | null;
  kris_dinilai_at: string | null;
  kris_alasan_kecuali: string | null;
  /** Dasar pengecualian efektif (jenis unit atau manual). */
  alasan_kecuali: string | null;
  kapasitas_maks: number | null;
  peruntukan_jk: "L" | "P" | "CAMPUR";
  peruntukan_usia: "DEWASA" | "ANAK" | "BAYI" | "CAMPUR";
  jumlah_tt: number;
  tt_jkn: number;
  tt_terisi: number;
  penilaian_terakhir_id: number | null;
  peringatan: string[];
};

export type HasilKriteria = { memenuhi: boolean; catatan?: string | null };
export type Penilaian = {
  id: number;
  kamar_id: number;
  tanggal: string;
  hasil: Record<string, HasilKriteria>;
  skor: number;
  memenuhi: number;
  penilai: string;
  catatan: string | null;
  created_by: number | null;
  created_at: string;
  dibuat_oleh?: string | null;
};
export type PenilaianDetail = Penilaian & { kamar_kode: string; kamar_nama: string; unit_nama: string; kelas_nama: string; jumlah_tt: number; kriteria: Kriteria[] };

export type KamarKrisDetail = KamarKris & { beds: { id: number; kode: string; status: string; alokasi_jkn: number }[]; penilaian: Penilaian[] };

export type PengaturanKris = { kepemilikan: "PEMERINTAH" | "SWASTA"; target_kris_persen: number; target_jkn_persen: number; target_isolasi_persen: number; maks_bed_kris: number };

export type Indikator = { kode: "KRIS" | "JKN" | "ISOLASI"; label: string; jumlah: number; persen: number; target: number; tercapai: boolean };
export type LaporanKris = {
  tanggal: string;
  pengaturan: PengaturanKris;
  tt: { total: number; kris: number; jkn: number; isolasi: number; dikecualikan: number; kris_peruntukan: number };
  skor: { indikator: Indikator[]; tercapai: number; jumlah_indikator: number };
  per_status: Record<StatusKris, number>;
  per_unit: { unit_id: number; unit_nama: string; unit_jenis: string; kamar: number; tt: number; tt_kris: number; tt_jkn: number; tt_isolasi: number; tt_dikecualikan: number }[];
  per_kriteria: { kode: string; label: string; dinilai: number; memenuhi: number }[];
  kamar_bermasalah: { id: number; nama: string; unit_nama: string; kris_status_efektif: StatusKris; kris_skor: number | null; peringatan: string[] }[];
};

export type AtributInput = {
  kris_peruntukan: boolean;
  kapasitas_maks: number | null;
  peruntukan_jk: KamarKris["peruntukan_jk"];
  peruntukan_usia: KamarKris["peruntukan_usia"];
  is_isolasi: boolean;
  jenis_isolasi: JenisIsolasi | null;
  tekanan_negatif: boolean;
  dikecualikan: boolean;
  kris_alasan_kecuali: string | null;
};

export const STATUS_KRIS: Record<StatusKris, { label: string; tone: Tone }> = {
  BELUM_DINILAI: { label: "Belum dinilai", tone: "neutral" },
  MEMENUHI: { label: "Memenuhi KRIS", tone: "success" },
  BELUM_MEMENUHI: { label: "Belum memenuhi", tone: "warning" },
  DIKECUALIKAN: { label: "Dikecualikan", tone: "info" },
};
export const LABEL_ISOLASI: Record<JenisIsolasi, string> = { AIRBORNE: "Airborne", DROPLET: "Droplet", KONTAK: "Kontak", IMUNOKOMPROMI: "Imunokompromi (protektif)" };
export const LABEL_JK = { L: "Laki-laki", P: "Perempuan", CAMPUR: "Campur" } as const;
export const LABEL_USIA = { DEWASA: "Dewasa", ANAK: "Anak", BAYI: "Bayi", CAMPUR: "Campur" } as const;
/** Jenis unit rawat (unit.jenis) — untuk pilihan ruang di filter. */
export const JENIS_UNIT_RAWAT = ["RAWAT_INAP", "ICU", "HCU", "ICCU", "NICU", "PICU", "PERINATOLOGI", "JIWA", "VK"];

export const krisKeys = {
  all: ["kris"] as const,
  kriteria: ["kris", "kriteria"] as const,
  kamar: (p: object) => ["kris", "kamar", p] as const,
  kamarDetail: (id: number | null) => ["kris", "kamar-detail", id] as const,
  penilaian: (id: number) => ["kris", "penilaian", id] as const,
  laporan: (unit: string) => ["kris", "laporan", unit] as const,
  pengaturan: ["kris", "pengaturan"] as const,
};

export const useKriteria = () => useQuery({ queryKey: krisKeys.kriteria, queryFn: ({ signal }) => api.get<KriteriaInfo>("/kris/kriteria", undefined, signal), staleTime: 30 * 60_000 });

export const useKamarKris = (p: { unit_id: string; status: string; q: string }) =>
  useQuery({
    queryKey: krisKeys.kamar(p),
    queryFn: ({ signal }) => api.get<KamarKris[]>("/kris/kamar", { unit_id: p.unit_id || undefined, status: p.status || undefined, q: p.q || undefined }, signal),
    placeholderData: keepPreviousData,
  });

export const useKamarKrisDetail = (id: number | null) =>
  useQuery({ queryKey: krisKeys.kamarDetail(id), queryFn: ({ signal }) => api.get<KamarKrisDetail>(`/kris/kamar/${id}`, undefined, signal), enabled: Boolean(id) });

export const usePenilaianKris = (id: number) => useQuery({ queryKey: krisKeys.penilaian(id), queryFn: ({ signal }) => api.get<PenilaianDetail>(`/kris/penilaian/${id}`, undefined, signal) });

export const useLaporanKris = (unit: string) =>
  useQuery({ queryKey: krisKeys.laporan(unit), queryFn: ({ signal }) => api.get<LaporanKris>("/kris/laporan", { unit_id: unit || undefined }, signal), placeholderData: keepPreviousData });

export const usePengaturanKris = () => useQuery({ queryKey: krisKeys.pengaturan, queryFn: ({ signal }) => api.get<PengaturanKris>("/kris/pengaturan", undefined, signal) });

/** Ruang rawat untuk filter (unit jenis rawat, aktif). */
export const useUnitRawat = () =>
  useQuery({
    queryKey: ["kris", "unit-rawat"],
    queryFn: ({ signal }) => api.get<{ value: number; label: string; jenis: string }[]>("/master/unit/options", { jenis: JENIS_UNIT_RAWAT }, signal),
    staleTime: 10 * 60_000,
  });

export function useKrisAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "put" | "patch"; path: string; body?: unknown }) => api[method]<unknown>(path, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: krisKeys.all });
      // Atribut kamar & alokasi JKN memengaruhi kesesuaian bed (Manajemen Bed) & bed board.
      qc.invalidateQueries({ queryKey: ["bed"] });
      qc.invalidateQueries({ queryKey: ["rawat-inap"] });
    },
  });
}
