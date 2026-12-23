/**
 * Hook data RRT / Code Blue (backend: /api/v1/rrt, migrasi 641).
 *
 * Mesin status (dikunci server):
 *   AKTIF ──terima──▶ DITERIMA ──tiba──▶ TIBA ──selesai──▶ SELESAI
 *     │  └──────────tiba──────────▲         ▲
 *     └──────────────selesai────────────────┘   (selesai dari AKTIF/DITERIMA/TIBA)
 *   AKTIF/DITERIMA/TIBA ──batal { alasan }──▶ BATAL
 *   Aktivasi CODE_BLUE manual untuk pasien yang masih punya aktivasi RRT berjalan = ESKALASI
 *   (aktivasi yang sama berubah jenis menjadi CODE_BLUE & status kembali AKTIF).
 * Izin: rrt.lihat / rrt.respon (lihat) · rrt.aktifkan / rrt.respon (aktivasi, batal) · rrt.respon (terima, tiba, selesai).
 */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { angka } from "@/lib/format";

export type JenisRrt = "RRT" | "CODE_BLUE";
export type StatusRrt = "AKTIF" | "DITERIMA" | "TIBA" | "SELESAI" | "BATAL";
export type HasilRrt = "STABIL_DI_RUANGAN" | "PINDAH_ICU" | "PINDAH_HCU" | "PINDAH_OK" | "ROSC" | "MENINGGAL" | "DNR" | "ALARM_PALSU" | "LAINNYA";

export type AktivasiRrt = {
  id: number;
  no_aktivasi: string;
  jenis: JenisRrt;
  pemicu: "NEWS2" | "MANUAL";
  kunjungan_id: number | null;
  pasien_id: number | null;
  unit_id: number | null;
  lokasi: string | null;
  tanda_vital_id: number | null;
  skor_news2: number | null;
  keterangan: string | null;
  status: StatusRrt;
  diaktifkan_at: string;
  diaktifkan_oleh: number | null;
  diterima_at: string | null;
  diterima_oleh: number | null;
  tiba_at: string | null;
  selesai_at: string | null;
  hasil: HasilRrt | null;
  tindakan: string | null;
  anggota_tim: string[] | null;
  catatan: string | null;
  alasan_batal: string | null;
  diselesaikan_oleh: number | null;
  unit_nama: string | null;
  no_rm: string | null;
  pasien_nama: string | null;
  is_rahasia: number | null;
  jenis_kelamin: "L" | "P" | null;
  tanggal_lahir: string | null;
  no_registrasi: string | null;
  dokter_id: number | null;
  dpjp_nama: string | null;
  diaktifkan_nama: string | null;
  diterima_nama: string | null;
  diselesaikan_nama: string | null;
  detik_terima: number | null;
  detik_tiba: number | null;
};

export type LaporanRrt = {
  ringkasan: {
    total: number;
    rrt: number;
    code_blue: number;
    otomatis_news2: number;
    batal: number;
    median_menit_terima: number | null;
    median_menit_tiba: number | null;
    persen_tiba_5_menit: number | null;
    per_hasil: Partial<Record<HasilRrt, number>>;
  };
  daftar: AktivasiRrt[];
};

export type LogParams = { dari?: string; sampai?: string; status?: string; jenis?: string };

export const rrtKeys = { all: ["rrt"] as const };

export function useRrtAktif(enabled = true) {
  return useQuery({ queryKey: ["rrt", "aktif"], queryFn: ({ signal }) => api.get<AktivasiRrt[]>("/rrt/aktif", undefined, signal), refetchInterval: 15_000, enabled });
}
export function useRrtLog(p: LogParams, enabled = true) {
  const q = Object.fromEntries(Object.entries(p).filter(([, v]) => v));
  return useQuery({ queryKey: ["rrt", "log", q], queryFn: ({ signal }) => api.get<AktivasiRrt[]>("/rrt", q, signal), enabled });
}
export function useRrtLaporan(dari: string, sampai: string, enabled = true) {
  return useQuery({ queryKey: ["rrt", "laporan", dari, sampai], queryFn: ({ signal }) => api.get<LaporanRrt>("/rrt/laporan", { dari, sampai }, signal), enabled: enabled && Boolean(dari && sampai) });
}
export function useRrt(id: number | null) {
  return useQuery({ queryKey: ["rrt", "detail", id], queryFn: ({ signal }) => api.get<AktivasiRrt>(`/rrt/${id}`, undefined, signal), enabled: Boolean(id) });
}

/** Aksi RRT (aktivasi, terima, tiba, selesai, batal) → semua data RRT dimuat ulang. */
export function useRrtAksi() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) => api.post<AktivasiRrt>(path, body ?? {}),
    onSuccess: (a) => {
      qc.setQueryData(["rrt", "detail", a.id], a);
      qc.invalidateQueries({ queryKey: rrtKeys.all });
      if (a.kunjungan_id) qc.invalidateQueries({ queryKey: ["rme", a.kunjungan_id] });
    },
  });
}

export const LABEL_JENIS: Record<JenisRrt, string> = { RRT: "RRT", CODE_BLUE: "Code Blue" };
export const STATUS_RRT: Record<StatusRrt, { label: string; tone: "neutral" | "info" | "primary" | "success" | "warning" | "danger" }> = {
  AKTIF: { label: "Menunggu tim", tone: "danger" },
  DITERIMA: { label: "Diterima tim", tone: "warning" },
  TIBA: { label: "Tim di lokasi", tone: "primary" },
  SELESAI: { label: "Selesai", tone: "success" },
  BATAL: { label: "Dibatalkan", tone: "neutral" },
};
export const STATUS_BERJALAN: StatusRrt[] = ["AKTIF", "DITERIMA", "TIBA"];
export const LABEL_HASIL: Record<HasilRrt, string> = {
  STABIL_DI_RUANGAN: "Stabil, tetap di ruangan",
  PINDAH_ICU: "Pindah ke ICU",
  PINDAH_HCU: "Pindah ke HCU",
  PINDAH_OK: "Ke kamar operasi",
  ROSC: "ROSC (sirkulasi spontan kembali)",
  MENINGGAL: "Meninggal",
  DNR: "DNR / tidak diresusitasi",
  ALARM_PALSU: "Alarm palsu",
  LAINNYA: "Lainnya",
};

/** Detik → "45 dtk" / "3 mnt 20 dtk" / "1 j 5 mnt". */
export function lamaDetik(d: number | null | undefined) {
  if (d === null || d === undefined || !Number.isFinite(d) || d < 0) return "-";
  const s = Math.round(d);
  if (s < 60) return `${s} dtk`;
  if (s < 3600) return `${Math.floor(s / 60)} mnt${s % 60 ? ` ${s % 60} dtk` : ""}`;
  const j = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${j} j${m ? ` ${m} mnt` : ""}`;
}
export const menit = (v: number | null | undefined) => (v === null || v === undefined ? "-" : `${angka(v, 1)} mnt`);

/** Lokasi tampilan: unit · kamar/bed atau lokasi bebas. */
export const lokasiRrt = (a: Pick<AktivasiRrt, "unit_nama" | "lokasi">) => [a.unit_nama, a.lokasi].filter((x) => x && String(x).trim()).join(" · ") || "-";
