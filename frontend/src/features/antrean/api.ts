/**
 * Tipe & hook data antrean (konsol loket, anjungan, layar TV).
 */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { ID } from "@/lib/types";

export type JenisAntrean = "ADMISI" | "POLI" | "FARMASI" | "KASIR";
export type StatusAntrean = "MENUNGGU" | "DIPANGGIL" | "DILAYANI" | "SELESAI" | "LEWAT" | "BATAL";

export type Antrean = {
  id: ID;
  tanggal: string;
  jenis: JenisAntrean;
  unit_id: ID | null;
  nakes_id: ID | null;
  nomor: number;
  kode: string;
  sumber: string;
  kode_booking: string | null;
  pasien_id: ID | null;
  kunjungan_id: ID | null;
  is_prioritas: number;
  status: StatusAntrean;
  loket: string | null;
  dipanggil_at: string | null;
  dilayani_at: string | null;
  selesai_at: string | null;
  jumlah_panggil: number;
  created_at: string;
  unit_nama: string | null;
  dokter_nama: string | null;
  pasien_nama: string | null;
  no_rm: string | null;
};

/** Versi publik (tanpa identitas pasien) dari layar TV & anjungan. */
export type AntreanPublik = Pick<Antrean, "id" | "kode" | "nomor" | "jenis" | "unit_id" | "unit_nama" | "dokter_nama" | "loket" | "status" | "jumlah_panggil" | "dipanggil_at">;

export type TiketAntrean = AntreanPublik & { tanggal: string; created_at: string; is_prioritas: number; menunggu_sebelum: number };

export type LayananHariIni = {
  unit_id: ID;
  unit_nama: string;
  unit_kode: string;
  dokter: { jadwal_id: ID; nakes_id: ID; nama: string; spesialisasi: string | null; jam_mulai: string; jam_selesai: string; kuota: number; sisa: number; /** jam praktik sesi ini sudah lewat */ sudah_tutup?: boolean }[];
};

export type DataDisplay = {
  dipanggil: AntreanPublik[];
  menunggu: { unit_id: ID | null; unit_nama: string; jumlah: number }[];
  berikutnya: AntreanPublik[];
};

export const STATUS_ANTREAN: Record<StatusAntrean, { label: string; tone: "neutral" | "warning" | "primary" | "success" | "danger" | "info" }> = {
  MENUNGGU: { label: "Menunggu", tone: "warning" },
  DIPANGGIL: { label: "Dipanggil", tone: "info" },
  DILAYANI: { label: "Dilayani", tone: "primary" },
  SELESAI: { label: "Selesai", tone: "success" },
  LEWAT: { label: "Dilewati", tone: "neutral" },
  BATAL: { label: "Batal", tone: "danger" },
};

export const JENIS_ANTREAN_LABEL: Record<JenisAntrean, string> = { ADMISI: "Pendaftaran", POLI: "Poliklinik", FARMASI: "Farmasi", KASIR: "Kasir" };

export function useAntreanList(params: { jenis: JenisAntrean; unit_id?: ID | null }) {
  return useQuery({
    queryKey: ["antrean", "list", params],
    queryFn: ({ signal }) => api.get<Antrean[]>("/antrean", { jenis: params.jenis, unit_id: params.unit_id ?? undefined }, signal),
    refetchInterval: 20_000, // cadangan jika koneksi realtime terputus
  });
}

export function useLayananHariIni() {
  return useQuery({
    queryKey: ["antrean", "layanan"],
    queryFn: ({ signal }) => api.get<LayananHariIni[]>("/antrean/publik/layanan", undefined, signal),
    refetchInterval: 60_000,
  });
}

export function useDisplayData(jenis: JenisAntrean, unitIds: ID[]) {
  return useQuery({
    queryKey: ["antrean", "display", jenis, unitIds],
    queryFn: ({ signal }) => api.get<DataDisplay>("/antrean/publik/display", { jenis, unit_ids: unitIds.join(",") || undefined }, signal),
    refetchInterval: 15_000,
  });
}

export type AksiAntrean = "panggil" | "panggil-ulang" | "layani" | "selesai" | "lewati" | "batal";

export function useAntreanMutations() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ["antrean"] });
  const berikutnya = useMutation({
    mutationFn: (body: { jenis: JenisAntrean; unit_id?: ID | null; loket: string }) => api.post<Antrean | null>("/antrean/panggil-berikutnya", body),
    onSuccess: refresh,
  });
  const aksi = useMutation({
    mutationFn: ({ id, aksi, loket }: { id: ID; aksi: AksiAntrean; loket?: string }) => api.post<Antrean>(`/antrean/${id}/${aksi}`, { loket }),
    onSuccess: refresh,
  });
  return { berikutnya, aksi };
}
