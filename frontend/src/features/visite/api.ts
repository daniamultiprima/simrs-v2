"use client";

/** VISITE DPJP & KEHADIRAN DOKTER — hook data (/api/v1/visite). */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

export type VisiteRuangan = {
  kunjungan_id: number;
  no_registrasi: string;
  waktu_mulai: string | null;
  no_rm: string;
  pasien_nama: string;
  jenis_kelamin: string;
  tanggal_lahir: string;
  bed_nama: string | null;
  dokter_id: number | null;
  dpjp_nama: string | null;
  visite_pertama: string | null;
  jumlah_visite: number;
  patuh_jam: boolean | null;
};
export type Visite = {
  id: number;
  kunjungan_id: number;
  nakes_id: number;
  waktu: string;
  peran: "DPJP_UTAMA" | "DPJP_TAMBAHAN" | "KONSULEN" | "DOKTER_JAGA";
  catatan: string | null;
  dokter_nama: string;
  spesialisasi: string | null;
  no_sip: string | null;
  ttd_path: string | null;
  created_by: number;
  created_at: string;
};
export type VisiteKunjungan = {
  kunjungan: { id: number; no_registrasi: string; no_rm: string; pasien_nama: string; jenis_kelamin: string; tanggal_lahir: string; waktu_mulai: string | null; waktu_selesai: string | null; dokter_id: number | null; unit_id: number };
  items: Visite[];
};
export type Kehadiran = {
  jadwal_id: number;
  nakes_id: number;
  unit_id: number;
  jam_mulai: string;
  jam_selesai: string;
  dokter_nama: string;
  unit_nama: string;
  status: StatusHadir | null;
  jam_datang: string | null;
  keterangan: string | null;
};
export type StatusHadir = "HADIR" | "TERLAMBAT" | "CUTI" | "TIDAK_PRAKTIK" | "DINAS_LUAR";
export type Inm7 = { dari: string; sampai: string; jam: { mulai: string; selesai: string }; total: number; patuh: number; persen: number | null; per_dokter: { nakes_id: number; dokter_nama: string; pasien_hari: number; patuh: number }[] };

export const PERAN_VISITE = [
  { value: "DPJP_UTAMA", label: "DPJP utama" },
  { value: "DPJP_TAMBAHAN", label: "DPJP tambahan" },
  { value: "KONSULEN", label: "Konsulen" },
  { value: "DOKTER_JAGA", label: "Dokter jaga" },
];
export const STATUS_HADIR: Record<StatusHadir, { label: string; tone: Tone }> = {
  HADIR: { label: "Hadir", tone: "success" },
  TERLAMBAT: { label: "Terlambat", tone: "warning" },
  CUTI: { label: "Cuti", tone: "danger" },
  TIDAK_PRAKTIK: { label: "Tidak praktik", tone: "danger" },
  DINAS_LUAR: { label: "Dinas luar", tone: "info" },
};
/** Target INM 7: ≥ 80% visite DPJP pukul 07.00–14.00. */
export const TARGET_INM7 = 80;

export function useVisiteRuangan(unit: string, tanggal: string) {
  return useQuery({ queryKey: ["visite", "ruangan", unit, tanggal], queryFn: ({ signal }) => api.get<VisiteRuangan[]>("/visite/ruangan", { unit_id: unit, tanggal }, signal), enabled: !!unit });
}
export function useVisiteKunjungan(kid: number | null) {
  return useQuery({ queryKey: ["visite", "kunjungan", kid], queryFn: ({ signal }) => api.get<VisiteKunjungan>(`/visite/kunjungan/${kid}`, undefined, signal), enabled: !!kid });
}
export function useKehadiran(tanggal: string) {
  return useQuery({ queryKey: ["visite", "kehadiran", tanggal], queryFn: ({ signal }) => api.get<{ tanggal: string; items: Kehadiran[] }>("/visite/kehadiran", { tanggal }, signal) });
}
export function useInm7(dari: string, sampai: string, enabled: boolean) {
  return useQuery({ queryKey: ["visite", "inm7", dari, sampai], queryFn: ({ signal }) => api.get<Inm7>("/visite/inm7", { dari, sampai }, signal), enabled });
}
export function useVisiteMutation<V, R = unknown>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: ["visite"] }) });
}
export const visiteApi = {
  catat: (kid: number, d: { nakes_id?: number | null; waktu?: string; peran: string; catatan?: string | null }) => api.post<Visite>(`/visite/kunjungan/${kid}`, d),
  hapus: (id: number, alasan: string) => api.delete(`/visite/${id}`, { alasan }),
  kehadiran: (d: { nakes_id: number; unit_id: number; tanggal: string; status: StatusHadir; jam_datang?: string | null; keterangan?: string | null }) => api.put("/visite/kehadiran", d),
};
