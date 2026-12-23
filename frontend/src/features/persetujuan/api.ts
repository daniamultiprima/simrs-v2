"use client";

/**
 * PERSETUJUAN BERBASIS NILAI — tipe, hook & helper respons 202 (backend modules/persetujuan).
 * Aksi di atas batas (kas keluar, bayar utang, terbitkan PO, diskon kasir) dijawab 202 dengan
 * `{ menunggu_persetujuan: true, no_pengajuan, pesan }` (langsung atau di `persetujuan`).
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api";

export type JenisPersetujuan = "KAS_KELUAR" | "BAYAR_HUTANG" | "PO_LOGISTIK" | "DISKON_KASIR";
export type StatusPersetujuan = "DIAJUKAN" | "DISETUJUI" | "DITOLAK" | "DIBATALKAN";

export type Pengajuan = {
  id: number;
  no_pengajuan: string;
  jenis: JenisPersetujuan;
  label: string;
  ref_tipe: string | null;
  ref_id: number | null;
  nominal: number;
  batas: number;
  ringkasan: string;
  data: Record<string, unknown>;
  status: StatusPersetujuan;
  diajukan_oleh: number;
  diajukan_nama: string | null;
  diajukan_at: string;
  diputus_nama: string | null;
  diputus_at: string | null;
  catatan: string | null;
  hasil: Record<string, unknown> | null;
  boleh_putus: boolean;
};

type InfoPersetujuan = { menunggu_persetujuan: true; no_pengajuan: string; pesan: string };

/** Ambil info persetujuan dari respons aksi (langsung, atau di properti `persetujuan`). */
export function infoPersetujuan(r: unknown): InfoPersetujuan | null {
  if (!r || typeof r !== "object") return null;
  const o = r as Record<string, unknown>;
  if (o.menunggu_persetujuan === true) return o as unknown as InfoPersetujuan;
  const p = o.persetujuan as Record<string, unknown> | undefined;
  if (p && p.menunggu_persetujuan === true) return p as unknown as InfoPersetujuan;
  return null;
}

/** Toast sesuai hasil: menunggu persetujuan (info) atau sukses biasa. Mengembalikan true bila menunggu. */
export function toastHasilAksi(r: unknown, sukses: () => void): boolean {
  const info = infoPersetujuan(r);
  if (info) {
    toast.info(`Menunggu persetujuan · ${info.no_pengajuan}`, { description: info.pesan, duration: 8000 });
    return true;
  }
  sukses();
  return false;
}

export const persetujuanKeys = {
  all: ["persetujuan"] as const,
  list: (p: Record<string, unknown>) => ["persetujuan", "list", p] as const,
  ringkasan: () => ["persetujuan", "ringkasan"] as const,
};

export function usePersetujuanList(params: { status?: string; jenis?: string; q?: string; page?: number }) {
  return useQuery({
    queryKey: persetujuanKeys.list(params),
    queryFn: ({ signal }) =>
      api.list<Pengajuan>("/persetujuan", params as Record<string, string>, signal) as Promise<{
        data: Pengajuan[];
        meta: { page: number; limit: number; total: number; totalPages: number; jenis: Record<JenisPersetujuan, string> };
      }>,
    placeholderData: keepPreviousData,
  });
}

export function usePersetujuanRingkasan() {
  return useQuery({
    queryKey: persetujuanKeys.ringkasan(),
    queryFn: ({ signal }) => api.get<{ menunggu: number; per_jenis: { jenis: JenisPersetujuan; label: string; n: number; nominal: number }[] }>("/persetujuan/ringkasan", undefined, signal),
    refetchInterval: 60_000,
  });
}

export function usePersetujuanAksi() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, aksi, body }: { id: number; aksi: "setujui" | "tolak" | "batal"; body: Record<string, unknown> }) => api.post<{ hasil?: Record<string, unknown> }>(`/persetujuan/${id}/${aksi}`, body),
    onSuccess: () => {
      // Aksi yang disetujui mengubah data modul lain (kas, utang, PO, tagihan) → segarkan semuanya.
      void qc.invalidateQueries();
    },
  });
}
