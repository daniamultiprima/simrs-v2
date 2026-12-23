/**
 * Hook data SATUSEHAT lanjutan (paket B1): kepatuhan 5 modul (N1-05), pemantauan ImagingStudy per
 * ACSN (N1-04), pasien tanpa NIK (N2-13). Backend: backend/src/modules/satusehat/lanjut.routes.js
 */
"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type Modul = "ENCOUNTER" | "CONDITION" | "MEDICATION" | "SPECIMEN" | "IMAGINGSTUDY";
export const MODUL_LABEL: Record<Modul, string> = {
  ENCOUNTER: "Encounter",
  CONDITION: "Condition (diagnosis)",
  MEDICATION: "Medication (obat)",
  SPECIMEN: "Specimen (lab)",
  IMAGINGSTUDY: "ImagingStudy (radiologi)",
};
export type RingkasModul = { modul: Modul; wajib: number; terpenuhi: number; persen: number | null };
export type Alarm = { tingkat: "KRITIS" | "PERINGATAN" | "INFO"; kode: string; pesan: string; jumlah?: number };
export type Kepatuhan = {
  periode: { dari: string; sampai: string };
  total_kunjungan: number;
  ringkasan: RingkasModul[];
  per_unit: { unit_id: number; unit: string; total: number; modul: RingkasModul[] }[];
  per_hari: { tanggal: string; total: number; lengkap: number; persen: number | null }[];
  alarm: Alarm[];
};
export type KekuranganRow = {
  kunjungan_id: number;
  no_registrasi: string;
  jenis: string;
  unit_nama: string;
  waktu_selesai: string;
  pasien_nama: string;
  no_rm: string;
  modul: Record<Modul, { wajib: boolean; ok: boolean }>;
  kekurangan: { modul: Modul; alasan: string[] }[];
};
export type FilterKepatuhan = { dari: string; sampai: string; unit_id?: string; jenis?: string; modul?: string; q?: string; page?: number };

export function useKepatuhan(f: FilterKepatuhan) {
  const { dari, sampai, unit_id, jenis } = f;
  return useQuery({
    queryKey: ["satusehat", "kepatuhan", { dari, sampai, unit_id, jenis }],
    queryFn: () => api.get<Kepatuhan>("/satusehat/kepatuhan", { dari, sampai, unit_id: unit_id || undefined, jenis: jenis || undefined }),
  });
}
export function useKekurangan(f: FilterKepatuhan) {
  return useQuery({
    queryKey: ["satusehat", "kepatuhan", "kekurangan", f],
    queryFn: () =>
      api.list<KekuranganRow>("/satusehat/kepatuhan/kekurangan", {
        dari: f.dari,
        sampai: f.sampai,
        unit_id: f.unit_id || undefined,
        jenis: f.jenis || undefined,
        modul: f.modul || undefined,
        q: f.q || undefined,
        page: f.page,
      }),
    placeholderData: keepPreviousData,
  });
}

// ---- ImagingStudy --------------------------------------------------------------------------
export type SrStatus = "PENDING" | "TERKIRIM" | "GAGAL" | "DILEWATI" | "BATAL";
export type MwlStatus = "TIDAK_AKTIF" | "PENDING" | "TERKIRIM" | "DITOLAK" | "GAGAL" | "BATAL";
export type IsStatus = "MENUNGGU" | "DITERIMA" | "BATAL";
type Tone = "neutral" | "warning" | "info" | "success" | "danger";
export const SR_STATUS: Record<SrStatus, { label: string; tone: Tone }> = {
  PENDING: { label: "Menunggu kirim", tone: "warning" },
  TERKIRIM: { label: "Terkirim", tone: "success" },
  GAGAL: { label: "Gagal", tone: "danger" },
  DILEWATI: { label: "Tertahan (data kurang)", tone: "warning" },
  BATAL: { label: "Batal", tone: "neutral" },
};
export const MWL_STATUS: Record<MwlStatus, { label: string; tone: Tone }> = {
  TIDAK_AKTIF: { label: "Gateway nonaktif", tone: "neutral" },
  PENDING: { label: "Antre", tone: "warning" },
  TERKIRIM: { label: "Di worklist", tone: "success" },
  DITOLAK: { label: "Ditolak broker", tone: "danger" },
  GAGAL: { label: "Gagal", tone: "danger" },
  BATAL: { label: "Batal", tone: "neutral" },
};
export const IS_STATUS: Record<IsStatus, { label: string; tone: Tone }> = {
  MENUNGGU: { label: "Menunggu citra", tone: "info" },
  DITERIMA: { label: "Diterima", tone: "success" },
  BATAL: { label: "Batal", tone: "neutral" },
};
export type PantauRow = {
  id: number;
  order_item_id: number;
  order_id: number;
  kunjungan_id: number;
  acsn: string;
  modalitas: string | null;
  sr_status: SrStatus;
  sr_id: string | null;
  sr_error: string | null;
  sr_attempts: number;
  sr_terkirim_at: string | null;
  sr_berikut_at: string | null;
  sr_dicabut: number;
  mwl_status: MwlStatus;
  mwl_error: string | null;
  mwl_terkirim_at: string | null;
  is_status: IsStatus;
  imagingstudy_id: string | null;
  is_ditemukan_at: string | null;
  is_error: string | null;
  is_ringkas: { modalitas: string[]; jumlah_series: number; jumlah_instance: number } | null;
  jumlah_cek: number;
  cek_terakhir_at: string | null;
  cek_berikut_at: string | null;
  created_at: string;
  layanan_nama?: string;
  no_order?: string;
  order_status?: string;
  waktu_order?: string;
  no_registrasi?: string;
  pasien_nama?: string;
  no_rm?: string;
};
export function useImagingList(p: { sr_status?: string; is_status?: string; q?: string; dari: string; sampai: string; page?: number }) {
  return useQuery({
    queryKey: ["satusehat", "imaging", p],
    queryFn: () => api.list<PantauRow>("/satusehat/imaging", { ...p, sr_status: p.sr_status || undefined, is_status: p.is_status || undefined, q: p.q || undefined }),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
}
/** Status imaging per item satu order radiologi (drawer order / RME). */
export function useImagingOrder(orderId: number | null, enabled = true) {
  return useQuery({
    queryKey: ["satusehat", "imaging", "order", orderId],
    queryFn: () => api.get<PantauRow[]>(`/satusehat/imaging/order/${orderId}`),
    enabled: Boolean(orderId) && enabled,
  });
}

// ---- Pasien tanpa NIK -------------------------------------------------------------------------
export type KategoriIdentitas = "IHS" | "NIK" | "BAYI" | "WNA" | "TANPA_IDENTITAS";
export type StatusTl = "PERLU_TINDAK_LANJUT" | "DIAJUKAN" | "SELESAI" | "TIDAK_DAPAT_DIKIRIM";
export const STATUS_TL: Record<StatusTl, string> = {
  PERLU_TINDAK_LANJUT: "Perlu tindak lanjut",
  DIAJUKAN: "Diajukan ke SATUSEHAT",
  SELESAI: "Selesai",
  TIDAK_DAPAT_DIKIRIM: "Tidak dapat dikirim",
};
export type TanpaNikRow = {
  pasien_id: number;
  no_rm: string;
  nama: string;
  jenis_kelamin: string;
  tanggal_lahir: string;
  kewarganegaraan: string | null;
  jenis_identitas_lain: string | null;
  punya_nik: boolean;
  kategori: KategoriIdentitas;
  kategori_label: string;
  otomatis: boolean;
  alasan: string | null;
  kunjungan_terakhir: string | null;
  jumlah_kunjungan: number;
  tindak_lanjut: { status: StatusTl; catatan: string | null; updated_at: string } | null;
};
export function useTanpaNik(p: { dari: string; sampai: string; kategori?: string; semua?: boolean; q?: string; page?: number }) {
  return useQuery({
    queryKey: ["satusehat", "tanpa-nik", p],
    queryFn: () => api.list<TanpaNikRow>("/satusehat/pasien-tanpa-nik", { ...p, kategori: p.kategori || undefined, semua: p.semua ? "true" : undefined, q: p.q || undefined }),
    placeholderData: keepPreviousData,
  });
}
