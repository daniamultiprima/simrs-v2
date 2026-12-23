/**
 * Tipe & hook klaim JKN lanjutan (ANALISIS-GAP-2026-NOV): SITB, special CMG stage 2, data klinis
 * E-Klaim 5.10.6, payor non-JKN (N1-06/07/08), pending/dispute (N2-01), BA & denda (N2-02),
 * pencegahan kecurangan (N2-07), pengaturan klaim lanjutan.
 */
"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

// ---- Pengaturan -------------------------------------------------------------------------------
export type PayorEklaim = { kode: string; label: string; payor_id: string; payor_cd: string; nomor_klaim: boolean; bayi: boolean };
export type PengaturanLanjut = {
  kedaluwarsa_bulan: number;
  peringatan_kedaluwarsa_hari: number;
  sitb_wajib: boolean;
  payor: PayorEklaim[];
  sla: { pending_hari: number; dispute_hari: number; jenis_hari: "KALENDER" | "KERJA" };
  denda: { jatuh_tempo_hari: number; jenis_hari: "KALENDER" | "KERJA"; persen_per_bulan: number; metode: "PRORATA" | "BULAN_PENUH" | "BULAN_MULAI" };
  fraud: { min_klaim: number; ambang_z: number; readmisi_hari: number; fragmentasi_hari: number; cppt_min_karakter: number };
};
export const usePengaturanLanjut = () => useQuery({ queryKey: ["klaim", "pengaturan-lanjut"], queryFn: () => api.get<PengaturanLanjut>("/klaim/pengaturan-lanjut") });

// ---- Per klaim (N1-06/07/08) ---------------------------------------------------------------------
export type Komponen = { appearance: number; pulse: number; grimace: number; activity: number; respiration: number };
export type Delivery = {
  delivery_sequence: number;
  delivery_method: "vaginal" | "sc" | "";
  delivery_dttm: string | null;
  letak_janin: "kepala" | "sungsang" | "lintang" | "" | null;
  kondisi: "livebirth" | "stillbirth" | "";
  use_manual: boolean;
  use_forcep: boolean;
  use_vacuum: boolean;
  shk_spesimen_ambil: "ya" | "tidak" | null;
  shk_lokasi?: "tumit" | "vena" | null;
  shk_alasan?: "tidak-dapat" | "akses-sulit" | null;
  shk_spesimen_dttm?: string | null;
};
export type Persalinan = { usia_kehamilan: number | null; gravida: number | null; partus: number | null; abortus: number | null; onset_kontraksi: string | null; delivery: Delivery[] };
export type DataKlinis = {
  icu_los?: number | null;
  ventilator?: { use_ind: boolean; start_dttm: string | null; stop_dttm: string | null; jam?: number | null; episode?: number } | null;
  persalinan?: Persalinan | null;
  apgar?: { menit_1: Komponen | null; menit_5: Komponen | null; total_1?: number | null; total_5?: number | null; lengkap?: boolean } | null;
  kantong_darah?: number | null;
  alteplase_ind?: boolean | null;
  dializer_single_use?: boolean | null;
  bayi_lahir_status_cd?: 1 | 2 | null;
  nomor_klaim_ibu?: string | null;
  ibu?: { kunjungan_id: number; no_sep: string | null; nomor_klaim: string | null } | null;
};
export type SpecialCmg = { code: string; description: string; type: string; tariff?: number };
export type InfoLanjut = {
  status_klaim: string;
  eklaim_aktif: boolean;
  mode_idrg: boolean;
  bisa_ubah: boolean;
  sitb: { wajib: boolean; wajib_final: boolean; diagnosis_tb: string[]; nomor_register: string | null; status: "VALID" | "INVALID" | "BATAL" | null; detail: string | null; divalidasi_at: string | null };
  special_cmg: { stage: number | null; kode_grup: string | null; grouper_error: boolean; opsi: SpecialCmg[]; dipilih: string[]; hasil: SpecialCmg[]; tarif_dasar: number | null; tarif_special_cmg: number | null; tarif_klaim: number | null; manual: boolean };
  data_klinis: { otomatis: DataKlinis; koreksi: DataKlinis; efektif: DataKlinis; peringatan: string[] };
  payor: { opsi: (PayorEklaim & { lengkap: boolean })[]; dipilih: string; nomor_klaim: string | null; nomor_klaim_at: string | null };
};
export const useInfoLanjut = (kunjunganId: number) => useQuery({ queryKey: ["klaim", "lanjut", kunjunganId], queryFn: () => api.get<InfoLanjut>(`/klaim/${kunjunganId}/lanjut`) });

// ---- N2-01 Pending & dispute -------------------------------------------------------------------
export type StatusSengketa = "TERBUKA" | "DIJAWAB" | "ESKALASI" | "SELESAI" | "DITUTUP";
export type Sengketa = {
  id: number;
  klaim_id: number;
  kunjungan_id: number;
  jenis: "PENDING" | "DISPUTE";
  kategori: string;
  alasan: string | null;
  sumber: "MANUAL" | "IMPOR";
  tgl_terima: string;
  tenggat: string;
  status: StatusSengketa;
  hasil: string | null;
  jawaban: string | null;
  tgl_jawab: string | null;
  tkmkb_tgl: string | null;
  tkmkb_catatan: string | null;
  tkmkb_hasil: string | null;
  pic_id: number | null;
  pic_nama: string | null;
  status_klaim: string;
  no_sep: string | null;
  tarif_klaim: number | null;
  no_registrasi: string;
  jenis_rawat: string;
  no_rm: string;
  pasien_nama: string;
  unit_nama: string;
  sisa_hari: number | null;
  terlambat: boolean;
};
export type SengketaDetail = Sengketa & {
  riwayat: { id: number; aksi: string; catatan: string | null; pengguna_nama: string | null; created_at: string }[];
  lampiran: { id: number; nama_asli: string; mime: string; ukuran: number; keterangan: string | null; created_at: string; pengunggah: string | null }[];
};
export const STATUS_SENGKETA: Record<StatusSengketa, { label: string; tone: "warning" | "info" | "accent" | "success" | "neutral" }> = {
  TERBUKA: { label: "Terbuka", tone: "warning" },
  DIJAWAB: { label: "Dijawab", tone: "info" },
  ESKALASI: { label: "Eskalasi TKMKB", tone: "accent" },
  SELESAI: { label: "Selesai", tone: "success" },
  DITUTUP: { label: "Ditutup", tone: "neutral" },
};
export const KATEGORI_SENGKETA: Record<string, string> = {
  KODING: "Koding diagnosis / prosedur",
  BUKTI_LAYANAN: "Bukti pelayanan / berkas pendukung",
  INDIKASI_MEDIS: "Indikasi medis / kesesuaian tindakan",
  EPISODE_BERULANG: "Episode berulang (readmisi / fragmentasi)",
  ADMINISTRASI: "Administrasi (SEP, identitas, tanggal)",
  TARIF: "Tarif / kelas rawat / naik kelas",
  OBAT_ALKES: "Obat & alkes (FORNAS, top-up)",
  LAINNYA: "Lainnya",
};
export type RekapSengketa = { kategori: { kategori: string; jenis: string; n: number; nilai: number }[]; status: { status: string; n: number; terlambat: number }[] };
export function useSengketaList(params: Record<string, string | number | undefined>) {
  return useQuery({
    queryKey: ["klaim", "sengketa", params],
    queryFn: ({ signal }) => api.list<Sengketa>("/klaim/sengketa", params, signal) as Promise<{ data: Sengketa[]; meta: { page: number; limit: number; total: number; totalPages: number; rekap: RekapSengketa } }>,
    placeholderData: keepPreviousData,
  });
}
export const useSengketaKlaim = (kunjunganId: number) => useQuery({ queryKey: ["klaim", "sengketa", "kunjungan", kunjunganId], queryFn: () => api.get<Sengketa[]>(`/klaim/${kunjunganId}/sengketa`) });

// ---- N2-02 BA & denda ---------------------------------------------------------------------------
export type RekapBa = { jumlah_klaim: number; nilai_dasar: number; klaim_terlambat: number; belum_dibayar: number; estimasi_denda: number; denda_diterima: number | null; selisih_denda: number | null };
export type Ba = { id: number; no_ba: string; tgl_ba: string; jenis_rawat: "RJ" | "RI" | "SEMUA"; periode: string | null; keterangan: string | null; denda_diterima: number | null; tgl_denda_diterima: string | null; pembuat: string | null; jatuh_tempo: string };
export type BaItem = {
  klaim_id: number;
  kunjungan_id: number;
  no_sep: string | null;
  status: string;
  tarif_klaim: number | null;
  nominal_disetujui: number | null;
  tgl_bayar: string | null;
  no_registrasi: string;
  jenis: string;
  no_rm: string;
  pasien_nama: string;
  dihitung: boolean;
  dasar_nominal: number;
  hari_terlambat: number;
  bulan: number;
  denda: number;
  terlambat: boolean;
  berjalan: boolean;
};
export type BaDetail = Ba & { pengaturan: PengaturanLanjut["denda"]; items: BaItem[]; rekap: RekapBa };

// ---- N2-07 Fraud --------------------------------------------------------------------------------
export type RefFraud = { jenis: { kode: string; label: string }[]; status: string[]; transisi: Record<string, string[]>; tindakan: string[]; sumber: string[]; terlapor: string[] };
export const useRefFraud = () => useQuery({ queryKey: ["klaim", "fraud", "referensi"], queryFn: () => api.get<RefFraud>("/klaim/fraud/referensi"), staleTime: 300_000 });
export const STATUS_KASUS: Record<string, { label: string; tone: "warning" | "info" | "danger" | "success" | "neutral" }> = {
  DUGAAN: { label: "Dugaan", tone: "warning" },
  INVESTIGASI: { label: "Investigasi", tone: "info" },
  TERBUKTI: { label: "Terbukti", tone: "danger" },
  TIDAK_TERBUKTI: { label: "Tidak terbukti", tone: "success" },
  DITUTUP: { label: "Ditutup", tone: "neutral" },
};
