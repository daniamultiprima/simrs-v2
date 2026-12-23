/**
 * Hook data modul Mutu & Keselamatan Pasien — backend /api/v1/mutu.
 */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type Satuan = "PERSEN" | "MENIT" | "RASIO" | "SKOR";
export type Indikator = {
  id: number;
  kode: string;
  nama: string;
  kategori: "INM" | "RS" | "UNIT";
  unit_id: number | null;
  unit_nama?: string | null;
  definisi: string | null;
  numerator: string;
  denominator: string;
  satuan: Satuan;
  arah: "NAIK" | "TURUN";
  target: number;
  sumber_data: "MANUAL" | "OTOMATIS" | "CAMPURAN";
  auto_kode: string | null;
  urutan: number;
  aktif: number;
};
export type Capaian = Indikator & { capaian_id: number | null; c_num: number | null; c_den: number | null; nilai: number | null; sumber: "MANUAL" | "OTOMATIS" | null; analisis: string | null; tercapai: boolean | null };
export type DashboardIndikator = Indikator & { seri: { periode: string; nilai: number | null; numerator: number | null; denominator: number | null; tercapai: boolean | null }[]; bulan_tercapai: number; bulan_terisi: number };

export type Grading = "BIRU" | "HIJAU" | "KUNING" | "MERAH";
export type Ikp = {
  id: number;
  no_laporan: string;
  jenis: "KTD" | "KNC" | "KTC" | "KPC" | "SENTINEL";
  tanggal_insiden: string;
  unit_id: number;
  unit_nama: string;
  pasien_id: number | null;
  no_rm: string | null;
  pasien_nama: string | null;
  kategori: string | null;
  kronologi: string;
  tindakan_segera: string | null;
  tindakan_oleh?: string | null;
  pelapor_pertama?: string | null;
  dampak: number;
  probabilitas: number;
  grading: Grading;
  pelapor_nama: string;
  anonim: number;
  milik_saya: boolean;
  status: "DILAPORKAN" | "DIVERIFIKASI" | "INVESTIGASI" | "SELESAI" | "DITOLAK";
  jenis_investigasi: "SEDERHANA" | "RCA" | null;
  tenggat_investigasi: string | null;
  rca: { lima_mengapa?: string[]; tulang_ikan?: Record<string, string>; akar_masalah?: string } | null;
  tindak_lanjut: string | null;
  rekomendasi: string | null;
  verifikator_nama: string | null;
  dilaporkan_eksternal_at: string | null;
  tindak_saran: { label: string; investigasi: string; hari: number };
  created_at: string;
};

export type Risiko = {
  id: number;
  unit_id: number;
  unit_nama: string;
  kategori: string;
  risiko: string;
  penyebab: string | null;
  akibat: string | null;
  dampak: number;
  probabilitas: number;
  skor_inheren: number;
  pengendalian: string | null;
  dampak_residual: number | null;
  probabilitas_residual: number | null;
  skor_residual: number | null;
  grading: Grading;
  grading_residual: Grading | null;
  pic_id: number | null;
  pic_nama: string | null;
  tenggat: string | null;
  status: "TERBUKA" | "DIMITIGASI" | "DITUTUP";
};

export const JENIS_IKP: Record<Ikp["jenis"], string> = {
  KTD: "Kejadian Tidak Diharapkan (KTD)",
  KNC: "Kejadian Nyaris Cedera (KNC)",
  KTC: "Kejadian Tidak Cedera (KTC)",
  KPC: "Kondisi Potensial Cedera (KPC)",
  SENTINEL: "Kejadian Sentinel",
};

/** Warna grading risiko — warna status (bukan warna seri) + selalu disertai teks. */
export const GRADING_CLS: Record<Grading, string> = {
  BIRU: "bg-blue-600 text-white",
  HIJAU: "bg-green-600 text-white",
  KUNING: "bg-yellow-400 text-yellow-950",
  MERAH: "bg-red-600 text-white",
};

export const DAMPAK = ["Tidak signifikan", "Minor", "Moderat", "Mayor", "Katastropik"];
export const PROBABILITAS = ["Sangat jarang", "Jarang", "Mungkin", "Sering", "Sangat sering"];

export function formatNilai(nilai: number | null | undefined, satuan: Satuan) {
  if (nilai == null) return "—";
  const n = Number(nilai).toLocaleString("id-ID", { maximumFractionDigits: 2 });
  return satuan === "PERSEN" ? `${n}%` : satuan === "MENIT" ? `${n} mnt` : n;
}
export const formatTarget = (i: Pick<Indikator, "arah" | "target" | "satuan">) => `${i.arah === "TURUN" ? "≤" : "≥"} ${formatNilai(i.target, i.satuan)}`;

export function useMatriks() {
  return useQuery({ queryKey: ["mutu", "matriks"], queryFn: () => api.get<{ matriks: { probabilitas: number; sel: { dampak: number; grading: Grading }[] }[] }>("/mutu/ikp/matriks"), staleTime: Infinity });
}

/** Grading lokal (sama persis dengan backend matriks.js) untuk pratinjau instan di form. */
export function gradingLokal(m: { probabilitas: number; sel: { dampak: number; grading: Grading }[] }[] | undefined, dampak: number, prob: number, jenis?: string): Grading | null {
  if (jenis === "SENTINEL") return "MERAH";
  return m?.find((r) => r.probabilitas === prob)?.sel.find((s) => s.dampak === dampak)?.grading ?? null;
}

export function useMutuMutation<V, R = unknown>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: ["mutu"] }) });
}
