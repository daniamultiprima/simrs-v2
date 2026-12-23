/**
 * Hook data IGD — waktu tiba, waktu tanggap, LOS & boarding (backend: /api/v1/igd, migrasi 641).
 */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { angka } from "@/lib/format";

type Statistik = { n: number; median: number | null; p90: number | null };
export type RingkasIgd = {
  jumlah: number;
  door_to_triage: Statistik;
  door_to_doctor: Statistik & { persen_patuh: number | null };
  los: Statistik & { persen_patuh: number | null; lebih_ambang: number };
  boarding: Statistik & { persen_patuh: number | null };
  dirawat: number;
  meninggal: number;
  doa: number;
};

/** Satu kunjungan IGD + durasi (menit, desimal). `id` = id kunjungan. */
export type WaktuIgd = {
  id: number;
  no_registrasi: string;
  status: string;
  unit_id: number;
  unit_nama: string;
  waktu_daftar: string;
  waktu_tiba: string | null;
  waktu_mulai: string | null;
  waktu_dokter_at: string | null;
  dokter_pertama_id: number | null;
  dokter_pertama_nama: string | null;
  keputusan_rawat_at: string | null;
  waktu_selesai: string | null;
  cara_pulang: string | null;
  keadaan_pulang: string | null;
  no_rm: string | null;
  pasien_nama: string;
  is_rahasia: number | null;
  triase_at: string | null;
  triase_level: number | null;
  admisi_ri_at: string | null;
  doa?: boolean;
  door_to_triage: number | null;
  door_to_doctor: number | null;
  sumber_dokter: "DOKTER" | "MULAI_LAYANI" | null;
  los: number | null;
  los_berjalan: number | null;
  boarding: number | null;
  boarding_berjalan: number | null;
};

export type KinerjaIgd = {
  periode: { dari: string; sampai: string };
  ambang: { dokter_menit: number; los_jam: number; boarding_jam: number };
  ringkasan: RingkasIgd;
  per_triase: (RingkasIgd & { level: number | null })[];
  per_hari: (RingkasIgd & { tanggal: string })[];
  kedatangan_per_jam: number[];
  daftar: WaktuIgd[];
};

export type ParamKinerja = { dari?: string; sampai?: string; unit_id?: string; ambang_dokter?: string; ambang_los_jam?: string; ambang_boarding_jam?: string };

export const igdKeys = { all: ["igd-mutu"] as const, waktu: (kid: number) => ["igd-mutu", "waktu", kid] as const };

export function useKinerjaIgd(p: ParamKinerja) {
  const q = Object.fromEntries(Object.entries(p).filter(([, v]) => v !== "" && v !== undefined));
  return useQuery({ queryKey: [...igdKeys.all, "kinerja", q], queryFn: ({ signal }) => api.get<KinerjaIgd>("/igd/kinerja", q, signal) });
}

export function useWaktuIgd(kid: number | null) {
  return useQuery({ queryKey: igdKeys.waktu(kid ?? 0), queryFn: ({ signal }) => api.get<WaktuIgd>(`/igd/kunjungan/${kid}/waktu`, undefined, signal), enabled: Boolean(kid) });
}

/** Mutation waktu IGD: hasil (WaktuIgd terbaru) disimpan ke cache; kinerja & RME dimuat ulang. */
export function useWaktuIgdMutation<V>(kid: number, fn: (v: V) => Promise<WaktuIgd>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      qc.setQueryData(igdKeys.waktu(kid), r);
      qc.invalidateQueries({ queryKey: [...igdKeys.all, "kinerja"] });
      qc.invalidateQueries({ queryKey: ["rme", kid] });
      qc.invalidateQueries({ queryKey: ["kunjungan"] });
    },
  });
}

/** Durasi menit → "4,5 mnt" / "3 j 15 mnt" / "2 hr 4 j". */
export function durasi(m: number | null | undefined) {
  if (m === null || m === undefined || !Number.isFinite(m)) return "-";
  if (m < 60) return `${angka(m, 1)} mnt`;
  const total = Math.round(m);
  const hari = Math.floor(total / 1440);
  const j = Math.floor((total % 1440) / 60);
  const mn = total % 60;
  if (hari) return `${hari} hr ${j} j`;
  return mn ? `${j} j ${mn} mnt` : `${j} j`;
}

export const persen = (v: number | null | undefined) => (v === null || v === undefined ? "-" : `${angka(v, 1)}%`);

export const LABEL_CARA_PULANG: Record<string, string> = {
  PULANG: "Pulang",
  DIRAWAT: "Dirawat inap",
  DIRUJUK: "Dirujuk",
  MENINGGAL: "Meninggal",
  APS: "Pulang atas permintaan sendiri",
  KABUR: "Melarikan diri",
};
