"use client";

/**
 * SHIFT KASIR — tipe & hook (backend billing/shift.routes.js → /billing/shift).
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { billingKeys } from "./api";

export type StatusShift = "BUKA" | "TUTUP" | "DISETOR";

export type RingkasanShift = {
  tunai: {
    modal: number;
    masuk: number;
    keluar: number;
    sistem: number;
    rincian: { kode: string; label: string; arah: 1 | -1; jumlah: number; n: number }[];
  };
  per_metode: { metode: string; jumlah: number; n: number }[];
  pakai_deposit: { jumlah: number; n: number };
  jumlah_transaksi: number;
  jumlah_batal: number;
};

export type TransaksiShift = {
  jenis: "BAYAR" | "BATAL" | "DEPOSIT" | "REFUND" | "DEPOSIT_BATAL" | "PENGGANTIAN";
  id: number;
  nomor: string;
  waktu: string;
  metode: string | null;
  jumlah: number;
  referensi: string | null;
  nama: string | null;
  dibatalkan_at: string | null;
  batal_di_shift_ini: boolean;
};

export type Shift = {
  id: number;
  no_shift: string;
  kasir_id: number;
  kasir_nama: string;
  loket: string | null;
  status: StatusShift;
  modal_awal: number;
  dibuka_at: string;
  catatan_buka: string | null;
  ditutup_at: string | null;
  ditutup_nama: string | null;
  sistem_tunai: number | null;
  fisik_tunai: number | null;
  selisih: number | null;
  pecahan: Record<string, number> | null;
  ringkasan: RingkasanShift | null;
  catatan_tutup: string | null;
  jurnal_selisih_id: number | null;
  jurnal_selisih_no: string | null;
  jurnal_selisih_status: string | null;
  setoran_kas_id: number | null;
  setoran_no_bukti: string | null;
  setoran_jumlah: number | null;
  setoran_tanggal: string | null;
  setoran_referensi: string | null;
  setoran_rekening: string | null;
  disetor_at: string | null;
  disetor_nama: string | null;
};

export type ShiftDetail = Shift & { ringkasan_live: RingkasanShift; transaksi: TransaksiShift[] };

/** Pecahan rupiah untuk hitung fisik (kertas & logam). */
export const PECAHAN = [100000, 50000, 20000, 10000, 5000, 2000, 1000, 500, 200, 100] as const;

export const STATUS_SHIFT: Record<StatusShift, { label: string; tone: "success" | "warning" | "info" }> = {
  BUKA: { label: "Buka", tone: "success" },
  TUTUP: { label: "Ditutup · belum disetor", tone: "warning" },
  DISETOR: { label: "Disetor", tone: "info" },
};

export const JENIS_TRX_SHIFT: Record<TransaksiShift["jenis"], { label: string; arah: 1 | -1 }> = {
  BAYAR: { label: "Pembayaran", arah: 1 },
  BATAL: { label: "Pembatalan", arah: -1 },
  DEPOSIT: { label: "Deposit", arah: 1 },
  REFUND: { label: "Pengembalian deposit", arah: -1 },
  DEPOSIT_BATAL: { label: "Batal deposit", arah: -1 },
  PENGGANTIAN: { label: "Penggantian obat", arah: -1 },
};

export const shiftKeys = {
  all: [...billingKeys.all, "shift"] as const,
  saya: () => [...billingKeys.all, "shift", "saya"] as const,
  list: (p: Record<string, unknown>) => [...billingKeys.all, "shift", "list", p] as const,
  detail: (id: number) => [...billingKeys.all, "shift", "detail", id] as const,
};

export function useShiftSaya(opts: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: shiftKeys.saya(),
    queryFn: ({ signal }) => api.get<{ shift: ShiftDetail | null; wajib_shift: boolean }>("/billing/shift/saya", undefined, signal),
    enabled: opts.enabled ?? true,
    refetchInterval: 60_000,
  });
}

export function useShiftList(params: { dari?: string; sampai?: string; kasir_id?: number | null; status?: string }) {
  return useQuery({
    queryKey: shiftKeys.list(params),
    queryFn: ({ signal }) => api.get<{ dari: string; sampai: string; items: Shift[] }>("/billing/shift", params as Record<string, string>, signal),
    placeholderData: keepPreviousData,
  });
}

export function useShiftDetail(id: number | null) {
  return useQuery({
    queryKey: shiftKeys.detail(id ?? 0),
    queryFn: ({ signal }) => api.get<ShiftDetail>(`/billing/shift/${id}`, undefined, signal),
    enabled: Boolean(id),
  });
}

/** Aksi shift (buka / tutup / buka kembali / setor) — menyegarkan seluruh data kasir. */
export function useShiftAksi() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) => api.post<ShiftDetail>(`/billing/shift${path}`, body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: billingKeys.all });
      void qc.invalidateQueries({ queryKey: ["akuntansi"] });
    },
  });
}
