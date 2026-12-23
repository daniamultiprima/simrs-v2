"use client";

/**
 * Tipe & hook PEMBAYARAN ONLINE (QRIS / payment gateway) untuk layar kasir.
 * Klien portal pasien memakai portalApi (features/portal/portal-api.ts) dengan tipe yang sama.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { billingKeys } from "@/features/billing/api";

export type ProviderPG = "MIDTRANS" | "XENDIT" | "STRIPE" | "SNAP_BI";
export type MetodePG = "QRIS" | "LINK" | "VA";
export type StatusPG = "MENUNGGU" | "DIBAYAR" | "KEDALUWARSA" | "DIBATALKAN" | "GAGAL" | "PERLU_TINJAU";

export type OpsiPG = { provider: ProviderPG; nama: string; mode: "DEV" | "PROD"; metode: MetodePG[]; qris_maks: number };

export type TransaksiPG = {
  id: number;
  provider: ProviderPG;
  order_id: string;
  tagihan_id: number;
  metode: MetodePG;
  saluran: string | null;
  status: StatusPG;
  jumlah: number;
  qr_string: string | null;
  /** true → QR berupa gambar dari provider, ambil lewat /transaksi/:id/qr (diproksikan server). */
  qr_gambar: boolean;
  redirect_url: string | null;
  /** Nomor virtual account (bank SNAP BI) selama menunggu pembayaran. */
  va_nomor?: string | null;
  va_bank?: string | null;
  kedaluwarsa_at: string;
  sisa_detik: number;
  dibayar_at: string | null;
  pembayaran_id: number | null;
  no_kwitansi: string | null;
  sumber: "KASIR" | "PORTAL";
  created_at: string;
  // Hanya untuk kasir:
  status_provider?: string | null;
  catatan?: string | null;
  ref_provider?: string | null;
  dibuat_oleh_nama?: string | null;
  no_tagihan?: string;
  pasien_nama?: string | null;
  no_rm?: string | null;
};

export const STATUS_PG: Record<StatusPG, { label: string; tone: "warning" | "success" | "neutral" | "danger" | "info" }> = {
  MENUNGGU: { label: "Menunggu pembayaran", tone: "warning" },
  DIBAYAR: { label: "Lunas", tone: "success" },
  KEDALUWARSA: { label: "Kedaluwarsa", tone: "neutral" },
  DIBATALKAN: { label: "Dibatalkan", tone: "neutral" },
  GAGAL: { label: "Gagal", tone: "danger" },
  PERLU_TINJAU: { label: "Perlu ditinjau", tone: "danger" },
};

export const NAMA_PROVIDER: Record<ProviderPG, string> = { MIDTRANS: "Midtrans", XENDIT: "Xendit", STRIPE: "Stripe", SNAP_BI: "Bank (SNAP BI)" };
export const LABEL_METODE_PG: Record<MetodePG, string> = { QRIS: "QRIS (scan di layar)", LINK: "Halaman pembayaran (VA, e-wallet, kartu)", VA: "Virtual Account bank (transfer)" };
/** Label singkat metode untuk daftar. */
export const SINGKAT_METODE_PG: Record<MetodePG, string> = { QRIS: "QRIS", LINK: "Halaman bayar", VA: "Virtual Account" };

export const pgKeys = {
  all: ["pembayaran-online"] as const,
  opsi: ["pembayaran-online", "opsi"] as const,
  trx: (id: number) => ["pembayaran-online", "trx", id] as const,
  list: (p: Record<string, unknown>) => ["pembayaran-online", "list", p] as const,
};

export function useOpsiPG(enabled = true) {
  return useQuery({ queryKey: pgKeys.opsi, queryFn: ({ signal }) => api.get<OpsiPG[]>("/payment-gateway/opsi", undefined, signal), staleTime: 60_000, enabled });
}

/** Status transaksi; dipoll setiap 3 detik selama masih MENUNGGU (server membatasi cek ke provider). */
export function useTransaksiPG(id: number | null) {
  return useQuery({
    queryKey: pgKeys.trx(id ?? 0),
    queryFn: ({ signal }) => api.get<TransaksiPG>(`/payment-gateway/transaksi/${id}`, undefined, signal),
    enabled: Boolean(id),
    refetchInterval: (q) => (q.state.data?.status === "MENUNGGU" ? 3000 : false),
  });
}

export function useDaftarPG(params: Record<string, string | undefined>) {
  return useQuery({ queryKey: pgKeys.list(params), queryFn: ({ signal }) => api.get<TransaksiPG[]>("/payment-gateway/transaksi", params, signal) });
}

/** Aksi kasir (buat / cek / batal) — setelah berhasil cache pembayaran online & billing di-refresh. */
export function useAksiPG() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body, idempotencyKey }: { path: string; body?: unknown; idempotencyKey?: string }) =>
      api.post<TransaksiPG>(path, body, idempotencyKey ? { idempotencyKey } : undefined),
    onSuccess: (t) => {
      qc.setQueryData(pgKeys.trx(t.id), t);
      qc.invalidateQueries({ queryKey: pgKeys.all });
      qc.invalidateQueries({ queryKey: billingKeys.all });
    },
  });
}

/** mm:ss */
export function hitungMundur(detik: number) {
  const d = Math.max(0, Math.floor(detik));
  return `${String(Math.floor(d / 60)).padStart(2, "0")}:${String(d % 60).padStart(2, "0")}`;
}
