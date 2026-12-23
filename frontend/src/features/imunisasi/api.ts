/**
 * API IMUNISASI — /api/v1/imunisasi
 * Pencatatan pemberian vaksin di RS; dilaporkan ke SATUSEHAT (resource Immunization, dibaca ASIK).
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

export type Rute = "IM" | "SC" | "ID" | "ORAL" | "IN";
export type StatusLapor = "ANTRE" | "TERKIRIM" | "GAGAL" | "DILAPORKAN_MANUAL" | "TIDAK_DILAPORKAN";
export type Vaksin = { id: number; kode: string; nama: string; kfa_kode: string | null; program: number; rute: Rute; dosis_ml: string | number | null; dosis_maks: number; urutan: number; aktif: number };
export type Imunisasi = {
  id: number;
  pasien_id: number;
  kunjungan_id: number | null;
  vaksin_id: number;
  vaksin_kode: string;
  vaksin_nama: string;
  kfa_kode: string | null;
  dosis_ke: number;
  waktu: string;
  no_batch: string;
  kedaluwarsa: string | null;
  lokasi_suntik: string | null;
  rute: Rute;
  dosis_ml: string | number | null;
  nakes_nama: string | null;
  kipi: string | null;
  status_lapor: StatusLapor;
  ihs_immunization: string | null;
  pesan: string | null;
  percobaan: number;
  batal_at: string | null;
  no_rm: string;
  pasien_nama: string;
  tanggal_lahir: string | null;
  no_registrasi: string | null;
};

export const LABEL_RUTE: Record<Rute, string> = { IM: "Intramuskular", SC: "Subkutan", ID: "Intradermal", ORAL: "Oral (tetes)", IN: "Intranasal" };
export const STATUS_LAPOR: Record<StatusLapor, { label: string; tone: Tone }> = {
  ANTRE: { label: "Antre lapor", tone: "warning" },
  TERKIRIM: { label: "Terkirim SATUSEHAT", tone: "success" },
  GAGAL: { label: "Gagal", tone: "danger" },
  DILAPORKAN_MANUAL: { label: "Diinput di ASIK", tone: "success" },
  TIDAK_DILAPORKAN: { label: "Dibatalkan", tone: "neutral" },
};

export const imnKeys = {
  all: ["imunisasi"] as const,
  list: (p: Record<string, unknown>) => ["imunisasi", "list", p] as const,
  pasien: (id: number) => ["imunisasi", "pasien", id] as const,
  vaksin: ["imunisasi", "vaksin"] as const,
};

export function useImunisasiList(p: { dari: string; sampai: string; status?: string; q?: string }) {
  return useQuery({ queryKey: imnKeys.list(p), queryFn: ({ signal }) => api.get<Imunisasi[]>("/imunisasi", { ...p, status: p.status || undefined, q: p.q || undefined }, signal), placeholderData: keepPreviousData });
}
export function useRiwayatImunisasi(pasienId: number | null) {
  return useQuery({ queryKey: imnKeys.pasien(pasienId ?? 0), queryFn: () => api.get<Imunisasi[]>(`/imunisasi/pasien/${pasienId}`), enabled: Boolean(pasienId) });
}
export function useVaksin() {
  return useQuery({ queryKey: imnKeys.vaksin, queryFn: ({ signal }) => api.list<Vaksin>("/imunisasi/vaksin", { limit: 100 }, signal).then((r) => r.data) });
}
export function useImnAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "patch"; path: string; body?: unknown }) => api[method]<unknown>(path, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: imnKeys.all }),
  });
}
