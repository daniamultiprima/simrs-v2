/**
 * API TRANSFUSI DI SAMPING PASIEN (closed-loop, N3-14) — /api/v1/bank-darah/samping-pasien
 * Pindai gelang + label kantong → pemeriksaan server → petugas kedua (double-check) → mulai.
 * Observasi TTV, selesai & reaksi memakai endpoint bank darah (/bank-darah/transfusi/:id/...).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";
import type { FaseObs, Golongan, Rhesus, StatusTransfusi } from "@/features/bank-darah/api";

export type Pemeriksaan = { kode: string; label: string; ok: boolean; pesan: string };
export type HasilPeriksa = { verifikasi_id?: number; lolos: boolean; pemeriksaan: Pemeriksaan[]; peringatan: string[]; alasan?: string | null };

export type AturanBedside = { wajib_verifikasi: number; batas_mulai_menit: number | null; batas_crossmatch_jam: number | null; maks_durasi_jam: number; interval_obs_menit: number; updated_at?: string };

export type BarisTransfusi = {
  id: number;
  status: StatusTransfusi;
  diserahkan_at: string;
  mulai_at: string | null;
  selesai_at: string | null;
  reaksi: number;
  permintaan_id: number;
  no_kantong: string;
  golongan: Golongan;
  rhesus: Rhesus;
  volume_ml: number | null;
  tgl_kedaluwarsa: string;
  no_permintaan: string;
  unit_id: number;
  unit_nama: string;
  komponen_kode: string;
  komponen_nama: string;
  kunjungan_id: number;
  no_registrasi: string;
  pasien_id: number;
  no_rm: string;
  pasien_nama: string;
  jenis_kelamin: "L" | "P";
  tanggal_lahir: string | null;
  jumlah_obs: number;
  obs_terakhir: string | null;
};

export type ObsBedside = { id: number; fase: FaseObs; waktu: string; sistolik: number | null; diastolik: number | null; nadi: number | null; respirasi: number | null; suhu: number | string | null; catatan: string | null; petugas_nama: string | null; tanda_reaksi: string[] };
export type JadwalObs = { fase: FaseObs; label: string; jatuh_tempo: string | null; status: "SELESAI" | "BELUM" | "TERLAMBAT" };
export type LogVerifikasi = { id: number; tahap: "CEK" | "MULAI"; hasil: "LOLOS" | "GAGAL"; metode: "PINDAI" | "KETIK"; pemeriksaan: Pemeriksaan[]; alasan: string | null; created_at: string; petugas1_nama: string; petugas2_nama: string | null; petugas2_username: string | null };

export type DetailBedside = {
  id: number;
  status: StatusTransfusi;
  permintaan_id: number;
  no_permintaan: string;
  komponen_kode: string;
  komponen_nama: string;
  diserahkan_at: string;
  penerima: string;
  mulai_at: string | null;
  selesai_at: string | null;
  volume_masuk_ml: number | null;
  reaksi: boolean;
  reaksi_jenis: string | null;
  reaksi_gejala: string | null;
  reaksi_tindakan: string | null;
  pelaksana_nama: string | null;
  pemeriksa2_nama: string | null;
  verifikasi_id: number | null;
  kantong: { id: number; no_kantong: string; golongan: Golongan; rhesus: Rhesus; volume_ml: number | null; tgl_kedaluwarsa: string; status: string };
  pasien: { id: number; no_rm: string; nama: string; jenis_kelamin: "L" | "P"; tanggal_lahir: string | null; golongan_bdrs: Golongan | null; rhesus_bdrs: Rhesus | null };
  kunjungan: { id: number; no_registrasi: string; status: string };
  crossmatch: { id: number; hasil: string; diperiksa_at: string } | null;
  aturan: AturanBedside;
  prasyarat: Pemeriksaan[];
  peringatan: string[];
  observasi: ObsBedside[];
  jadwal: JadwalObs[];
  melewati_durasi: boolean;
  batas_selesai: string | null;
  verifikasi: LogVerifikasi[];
};

export const STATUS_BEDSIDE: Record<StatusTransfusi, { label: string; tone: Tone }> = {
  DISERAHKAN: { label: "Menunggu verifikasi", tone: "warning" },
  BERLANGSUNG: { label: "Berlangsung", tone: "info" },
  SELESAI: { label: "Selesai", tone: "success" },
  DIHENTIKAN: { label: "Dihentikan (reaksi)", tone: "danger" },
  DIKEMBALIKAN: { label: "Dikembalikan", tone: "neutral" },
};

/** Gejala reaksi transfusi untuk daftar periksa cepat (gabungan ke kolom "gejala"). */
export const GEJALA_REAKSI = [
  "Demam (naik ≥ 1 °C)",
  "Menggigil / kaku",
  "Gatal / urtikaria",
  "Sesak napas / mengi",
  "Hipotensi",
  "Takikardia",
  "Nyeri dada / pinggang",
  "Nyeri di lokasi infus",
  "Mual / muntah",
  "Urin gelap / hemoglobinuria",
  "Gelisah / rasa akan mati",
  "Perdarahan tidak biasa",
];

export const JENIS_REAKSI = [
  "Reaksi alergi ringan (urtikaria)",
  "Febris non-hemolitik (FNHTR)",
  "Reaksi hemolitik akut (dugaan)",
  "Anafilaksis",
  "TACO (kelebihan cairan)",
  "TRALI (dugaan)",
  "Kontaminasi bakteri (dugaan)",
  "Lainnya",
];

export const qkBedside = ["transfusi-bedside"] as const;

export function useWorklist(unitId: string) {
  return useQuery({ queryKey: [...qkBedside, "worklist", unitId], queryFn: () => api.get<BarisTransfusi[]>("/bank-darah/samping-pasien/worklist", { unit_id: unitId || undefined }), refetchInterval: 60_000 });
}
export function useDetailBedside(id: number | null) {
  return useQuery({ queryKey: [...qkBedside, "detail", id], queryFn: () => api.get<DetailBedside>(`/bank-darah/samping-pasien/transfusi/${id}`), enabled: Boolean(id), refetchInterval: 60_000 });
}
export function useAturanBedside() {
  return useQuery({ queryKey: [...qkBedside, "aturan"], queryFn: () => api.get<AturanBedside>("/bank-darah/samping-pasien/aturan") });
}

/** Mutasi umum; semua query transfusi (dan bank darah) disegarkan setelahnya. */
export function useBedsideAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "put"; path: string; body?: unknown }) => api[method]<unknown>(path, body),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: qkBedside });
      qc.invalidateQueries({ queryKey: ["bank-darah"] });
    },
  });
}
