"use client";

/**
 * Hook data IMPLAN TERSTRUKTUR operasi (GS1/UDI, N2-38) — /api/v1/kamar-operasi/jadwal/:jid/implan.
 */
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type SisiImplan = "KANAN" | "KIRI" | "BILATERAL" | "TIDAK_BERLAKU";
export type SumberImplan = "PINDAI" | "MANUAL" | "MIGRASI_TEKS";

export type Implan = {
  id: number;
  jadwal_id: number;
  barang_id: number | null;
  barang_kode: string | null;
  barang_nama: string | null;
  nama: string;
  gtin: string | null;
  udi_mentah: string | null;
  lot: string | null;
  serial: string | null;
  kedaluwarsa: string | null;
  tgl_produksi: string | null;
  produsen: string | null;
  jumlah: number;
  lokasi: string | null;
  sisi: SisiImplan | null;
  sumber: SumberImplan;
  kedaluwarsa_saat_pasang: number;
  alasan_kedaluwarsa: string | null;
  catatan: string | null;
  dibuat_nama: string | null;
  created_at: string;
};

export type DaftarImplan = { jadwal_id: number; status: string; boleh_ubah: boolean; teks_lama: string | null; items: Implan[] };

export type ImplanInput = {
  udi_mentah?: string | null;
  barang_id?: number | null;
  nama?: string | null;
  gtin?: string | null;
  lot?: string | null;
  serial?: string | null;
  kedaluwarsa?: string | null;
  tgl_produksi?: string | null;
  produsen?: string | null;
  jumlah?: number;
  lokasi?: string | null;
  sisi?: SisiImplan | null;
  alasan_kedaluwarsa?: string | null;
  catatan?: string | null;
};

export const SISI_IMPLAN: { value: SisiImplan; label: string }[] = [
  { value: "KANAN", label: "Kanan" },
  { value: "KIRI", label: "Kiri" },
  { value: "BILATERAL", label: "Bilateral" },
  { value: "TIDAK_BERLAKU", label: "Tidak berlaku" },
];
export const LABEL_SISI: Record<SisiImplan, string> = { KANAN: "Kanan", KIRI: "Kiri", BILATERAL: "Bilateral", TIDAK_BERLAKU: "Tidak berlaku" };
export const SUMBER_IMPLAN: Record<SumberImplan, { label: string; tone: "success" | "neutral" | "warning" }> = {
  PINDAI: { label: "Pindai GS1", tone: "success" },
  MANUAL: { label: "Manual", tone: "neutral" },
  MIGRASI_TEKS: { label: "Teks lama", tone: "warning" },
};

export function useImplan(jid: number | null, enabled = true) {
  return useQuery({
    queryKey: ["ok", "implan", jid],
    queryFn: ({ signal }) => api.get<DaftarImplan>(`/kamar-operasi/jadwal/${jid}/implan`, undefined, signal),
    enabled: enabled && Boolean(jid),
  });
}
