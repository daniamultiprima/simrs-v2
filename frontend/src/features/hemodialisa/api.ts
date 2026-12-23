/**
 * API HEMODIALISA — /api/v1/hemodialisa
 * Sesi HD melekat ke kunjungan RJ di unit HD; tagihan tindakan HD dibentuk saat sesi selesai.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

export type Shift = "PAGI" | "SIANG" | "SORE" | "MALAM";
export type StatusSesi = "DIJADWALKAN" | "BERLANGSUNG" | "SELESAI" | "BATAL";
export type StatusMesin = "SIAP" | "DIPAKAI" | "PERAWATAN" | "RUSAK";
export type AksesVaskular = "AV_SHUNT" | "CDL" | "FEMORAL" | "GRAFT" | "LAINNYA";

export type Mesin = { id: number; unit_id: number; unit_nama?: string; kode: string; nama: string; merk: string | null; no_seri: string | null; status: StatusMesin; khusus: string | null; aktif: number | boolean };
export type Jadwal = { id: number; pasien_id: number; no_rm: string; pasien_nama: string; mesin_id: number; mesin_kode: string; mesin_nama: string; hari: number; shift: Shift; catatan: string | null };
export type Observasi = { id: number; sesi_id: number; waktu: string; sistolik: number | null; diastolik: number | null; nadi: number | null; respirasi: number | null; suhu: number | string | null; qb: number | null; uf_rate: number | null; tmp: number | null; vp: number | null; catatan: string | null };
export type Sesi = {
  id: number;
  kunjungan_id: number;
  mesin_id: number | null;
  tanggal: string;
  shift: Shift;
  status: StatusSesi;
  akses_vaskular: AksesVaskular | null;
  bb_kering: number | string | null;
  bb_pre: number | string | null;
  bb_post: number | string | null;
  td_pre: string | null;
  td_post: string | null;
  keluhan_pre: string | null;
  uf_goal: number | null;
  uf_tercapai: number | null;
  qb: number | null;
  qd: number | null;
  durasi_menit: number | null;
  dialisat: string | null;
  dialiser: string | null;
  dialiser_reuse: number | null;
  heparin_awal: number | null;
  heparin_lanjut: number | null;
  komplikasi: string | null;
  catatan: string | null;
  layanan_id: number | null;
  layanan_nama: string | null;
  mulai_at: string | null;
  selesai_at: string | null;
  petugas_id: number | null;
  petugas_nama: string | null;
  pasien_id: number;
  no_rm: string;
  pasien_nama: string;
  jenis_kelamin: "L" | "P";
  tanggal_lahir: string;
  alergi: string | null;
  no_registrasi: string;
  penjamin_nama: string;
  mesin_kode: string | null;
  mesin_nama: string | null;
  mesin_khusus: string | null;
  observasi?: Observasi[];
};
export type RekapHD = { sesi: number; selesai: number | string; batal: number | string; dengan_komplikasi: number | string; pasien: number; rata_uf: number | string | null; per_mesin: { kode: string; nama: string; sesi: number }[] };

export const SHIFTS: Shift[] = ["PAGI", "SIANG", "SORE", "MALAM"];
export const LABEL_SHIFT: Record<Shift, string> = { PAGI: "Pagi", SIANG: "Siang", SORE: "Sore", MALAM: "Malam" };
export const HARI = ["", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"];
export const STATUS_SESI: Record<StatusSesi, { label: string; tone: Tone }> = {
  DIJADWALKAN: { label: "Dijadwalkan", tone: "neutral" },
  BERLANGSUNG: { label: "Berlangsung", tone: "info" },
  SELESAI: { label: "Selesai", tone: "success" },
  BATAL: { label: "Batal", tone: "danger" },
};
export const STATUS_MESIN: Record<StatusMesin, { label: string; tone: Tone }> = {
  SIAP: { label: "Siap", tone: "success" },
  DIPAKAI: { label: "Dipakai", tone: "info" },
  PERAWATAN: { label: "Perawatan", tone: "warning" },
  RUSAK: { label: "Rusak", tone: "danger" },
};
export const LABEL_AKSES: Record<AksesVaskular, string> = { AV_SHUNT: "AV shunt / fistula", CDL: "CDL (kateter double lumen)", FEMORAL: "Femoral", GRAFT: "AV graft", LAINNYA: "Lainnya" };

export const hdKeys = {
  all: ["hd"] as const,
  sesi: (p: Record<string, unknown>) => ["hd", "sesi", p] as const,
  detail: (id: number) => ["hd", "detail", id] as const,
  jadwal: ["hd", "jadwal"] as const,
  mesin: (p: Record<string, unknown>) => ["hd", "mesin", p] as const,
  rekap: (p: Record<string, unknown>) => ["hd", "rekap", p] as const,
};

export function useSesiList(p: { tanggal: string; shift?: string; status?: string; q?: string }) {
  return useQuery({ queryKey: hdKeys.sesi(p), queryFn: ({ signal }) => api.get<Sesi[]>("/hemodialisa/sesi", { ...p, shift: p.shift || undefined, status: p.status || undefined, q: p.q || undefined }, signal), placeholderData: keepPreviousData, refetchInterval: 30_000 });
}
export function useSesi(id: number | null) {
  return useQuery({ queryKey: hdKeys.detail(id ?? 0), queryFn: () => api.get<Sesi>(`/hemodialisa/sesi/${id}`), enabled: Boolean(id) });
}
export function useJadwal() {
  return useQuery({ queryKey: hdKeys.jadwal, queryFn: () => api.get<Jadwal[]>("/hemodialisa/jadwal") });
}
export function useMesinList(p: Record<string, string | number> = {}) {
  return useQuery({ queryKey: hdKeys.mesin(p), queryFn: ({ signal }) => api.list<Mesin>("/hemodialisa/mesin", { limit: 100, ...p }, signal), placeholderData: keepPreviousData });
}

/** Mutasi generik HD — menyegarkan semua cache HD. */
export function useHdAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "patch" | "delete"; path: string; body?: unknown }) =>
      method === "delete" ? api.delete<unknown>(path, body) : api[method]<unknown>(path, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: hdKeys.all }),
  });
}
