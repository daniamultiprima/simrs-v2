"use client";

/** Tipe & hook EDC/ECR kasir (backend /api/v1/payment-gateway/edc, N3-11). */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";
import { billingKeys } from "@/features/billing/api";

export type Terminal = {
  id: number;
  kode: string;
  nama: string;
  bank: string | null;
  unit_id: number | null;
  protokol: "HTTP_JSON" | "TCP_JSON";
  host: string;
  port: number;
  path: string | null;
  batas_waktu_detik: number;
  merchant_id: string | null;
  terminal_id: string | null;
  aktif: boolean | number;
  ada_token: boolean;
  value: number;
  label: string;
};
export type StatusEdc = "MENUNGGU" | "DISETUJUI" | "DITOLAK" | "GAGAL" | "TIDAK_PASTI" | "PERLU_TINJAU" | "DIBATALKAN";
export type TransaksiEdc = {
  id: number;
  no_ref: string;
  terminal_id: number;
  terminal_kode: string;
  terminal_nama: string;
  tagihan_id: number;
  no_tagihan: string;
  metode: "DEBIT" | "KREDIT" | "QRIS";
  jumlah: number;
  status: StatusEdc;
  approval_code: string | null;
  rrn: string | null;
  kartu: string | null;
  pesan: string | null;
  pembayaran_id: number | null;
  no_kwitansi: string | null;
  sumber_approval: "TERMINAL" | "MANUAL" | null;
  kasir_nama: string | null;
  created_at: string;
};

export const STATUS_EDC: Record<StatusEdc, { label: string; tone: Tone }> = {
  MENUNGGU: { label: "Menunggu terminal", tone: "info" },
  DISETUJUI: { label: "Disetujui", tone: "success" },
  DITOLAK: { label: "Ditolak", tone: "danger" },
  GAGAL: { label: "Gagal terhubung", tone: "danger" },
  TIDAK_PASTI: { label: "Tidak pasti — cek struk", tone: "warning" },
  PERLU_TINJAU: { label: "Perlu ditinjau (void)", tone: "danger" },
  DIBATALKAN: { label: "Dibatalkan", tone: "neutral" },
};

export const edcKeys = { all: ["edc"] as const };

export function useTerminal(semua = false, enabled = true) {
  return useQuery({ queryKey: [...edcKeys.all, "terminal", semua], queryFn: ({ signal }) => api.get<Terminal[]>("/payment-gateway/edc/terminal", semua ? { semua: "1" } : undefined, signal), enabled, staleTime: 60_000 });
}
export function useTransaksiEdc(params: Record<string, string>) {
  return useQuery({ queryKey: [...edcKeys.all, "trx", params], queryFn: ({ signal }) => api.get<TransaksiEdc[]>("/payment-gateway/edc/transaksi", params, signal) });
}
export function useAksiEdc() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body, idempotencyKey }: { path: string; body?: unknown; idempotencyKey?: string }) => api.post<TransaksiEdc>(path, body ?? {}, idempotencyKey ? { idempotencyKey } : undefined),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: edcKeys.all });
      qc.invalidateQueries({ queryKey: billingKeys.all });
    },
  });
}
