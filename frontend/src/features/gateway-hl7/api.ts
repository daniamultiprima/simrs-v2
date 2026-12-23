/**
 * Hook data Gateway HL7 v2 / ASTM (backend modules/hl7).
 */
"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type StatusPesan = "PENDING" | "PROSES" | "TERKIRIM" | "DITOLAK" | "GAGAL" | "BATAL" | "DITERIMA" | "ERROR";

export const STATUS_PESAN: Record<StatusPesan, { label: string; tone: "neutral" | "warning" | "info" | "success" | "danger" }> = {
  PENDING: { label: "Menunggu", tone: "warning" },
  PROSES: { label: "Diproses", tone: "info" },
  TERKIRIM: { label: "Terkirim (ACK)", tone: "success" },
  DITOLAK: { label: "Ditolak tujuan", tone: "danger" },
  GAGAL: { label: "Gagal kirim", tone: "danger" },
  BATAL: { label: "Dibatalkan", tone: "neutral" },
  DITERIMA: { label: "Diterima", tone: "success" },
  ERROR: { label: "Galat", tone: "danger" },
};

export type PesanHl7 = {
  id: number;
  arah: "KELUAR" | "MASUK";
  protokol: "HL7" | "ASTM";
  tipe: string;
  kontrol: string | null;
  tujuan: "LIS" | "RIS" | null;
  control_id: string | null;
  pengirim: string | null;
  order_id: number | null;
  no_order: string | null;
  pasien_id?: number | null;
  kunjungan_id?: number | null;
  status: StatusPesan;
  ack_code: string | null;
  ack_pesan: string | null;
  error: string | null;
  attempts: number;
  next_attempt_at: string;
  jumlah_hasil: number | null;
  remote: string | null;
  durasi_ms: number | null;
  terkirim_at: string | null;
  created_at: string;
  updated_at: string;
  payload?: string | null;
};

export type StatusGateway = {
  aktif: boolean;
  lis: { terisi: boolean; port: number };
  ris: { terisi: boolean; port: number };
  versi: string;
  pendengar: { diminta: boolean; berjalan: boolean; port_mllp: number | null; port_astm: number | null; sejak: string | null; galat: string | null; diterima: number; ditolak: number; terakhir_at: string | null };
  ringkas_24_jam: { arah: string; status: StatusPesan; n: number }[];
};

export type FilterPesan = { arah: string; status: string; tujuan: string; protokol: string; jenis_pesan?: string; q: string; dari: string; sampai: string; page: string };

export function usePesanHl7(f: FilterPesan) {
  return useQuery({
    queryKey: ["hl7", "pesan", f],
    queryFn: ({ signal }) => api.list<PesanHl7>("/hl7/pesan", { ...f, limit: 25 }, signal),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });
}

export function useDetailPesan(id: number | null) {
  return useQuery({
    queryKey: ["hl7", "pesan", "detail", id],
    queryFn: ({ signal }) => api.get<PesanHl7>(`/hl7/pesan/${id}`, undefined, signal),
    enabled: Boolean(id),
  });
}

export function useStatusGateway() {
  return useQuery({ queryKey: ["hl7", "status"], queryFn: ({ signal }) => api.get<StatusGateway>("/hl7/status", undefined, signal), refetchInterval: 60_000 });
}

export function useKirimUlang() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.post<PesanHl7>(`/hl7/pesan/${id}/ulang`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["hl7"] }),
  });
}
