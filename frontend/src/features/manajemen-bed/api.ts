"use client";

/**
 * API MANAJEMEN BED LANJUT — /api/v1/bed (backlog P2-03).
 * Papan okupansi, daftar tunggu / permintaan bed, tugas kebersihan (housekeeping),
 * rencana & order pulang, serta metrik alur pasien. Status bed tetap milik modul rawat inap.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";
import type { BedStatus } from "@/features/rawat-inap/api";

// ---------------------------------------------------------------------------
// Tipe
// ---------------------------------------------------------------------------
export type UnitOkupansi = {
  unit_id: number;
  unit_nama: string;
  unit_jenis: string;
  total: number;
  terisi: number;
  siap: number;
  kotor: number;
  dibersihkan: number;
  dipesan: number;
  rusak: number;
  siap_isolasi: number;
  terisi_l: number;
  terisi_p: number;
  bor: number;
  kotor_terlama_menit: number | null;
  estimasi_pulang_hari_ini: number;
  estimasi_pulang_besok: number;
  order_pulang: number;
  antrean: number;
  antrean_cito: number;
};
export type Okupansi = {
  units: UnitOkupansi[];
  ringkasan: {
    total: number;
    terisi: number;
    siap: number;
    kotor: number;
    dibersihkan: number;
    dipesan: number;
    rusak: number;
    bor: number;
    estimasi_pulang_hari_ini: number;
    order_pulang: number;
    antrean: number;
    antrean_tanpa_ruang: number;
    antrean_terlama_menit: number | null;
  };
  server_time: string;
};

export type StatusPermintaan = "MENUNGGU" | "DIALOKASIKAN" | "SELESAI" | "BATAL";
export type Prioritas = "CITO" | "SEGERA" | "ELEKTIF";
export type SumberPermintaan = "IGD" | "RAWAT_JALAN" | "OK" | "ELEKTIF" | "RUJUKAN_MASUK" | "PINDAH_RUANG";
export type JenisIsolasi = "AIRBORNE" | "DROPLET" | "KONTAK" | "IMUNOKOMPROMI";

export type Permintaan = {
  id: number;
  no_permintaan: string;
  pasien_id: number;
  kunjungan_asal_id: number | null;
  sumber: SumberPermintaan;
  prioritas: Prioritas;
  unit_tujuan_id: number | null;
  kelas_id: number | null;
  butuh_isolasi: number;
  jenis_isolasi: JenisIsolasi | null;
  dokter_id: number | null;
  indikasi: string;
  rencana_masuk: string | null;
  catatan: string | null;
  status: StatusPermintaan;
  tempat_tidur_id: number | null;
  kunjungan_ri_id: number | null;
  diminta_at: string;
  dialokasikan_at: string | null;
  masuk_at: string | null;
  batal_at: string | null;
  alasan_batal: string | null;
  no_rm: string | null;
  pasien_nama: string;
  /** true = pasien rahasia & pengguna tanpa akses.rahasia (nama/No. RM disamarkan). */
  rahasia?: boolean;
  jenis_kelamin: "L" | "P";
  tanggal_lahir: string | null;
  umur_tahun: number | null;
  asal_no_registrasi: string | null;
  asal_jenis: string | null;
  asal_unit_nama: string | null;
  unit_tujuan_nama: string | null;
  kelas_nama: string | null;
  dokter_nama: string | null;
  bed_nama: string | null;
  bed_unit_id: number | null;
  ri_no_registrasi: string | null;
  menit_tunggu: number;
};

export type PermintaanInput = {
  pasien_id?: number | null;
  kunjungan_asal_id?: number | null;
  sumber?: SumberPermintaan | null;
  prioritas: Prioritas;
  unit_tujuan_id?: number | null;
  kelas_id?: number | null;
  butuh_isolasi: boolean;
  jenis_isolasi?: JenisIsolasi | null;
  dokter_id?: number | null;
  indikasi: string;
  rencana_masuk?: string | null;
  catatan?: string | null;
};

export type TempatTidur = {
  id: number;
  kode: string;
  status: BedStatus;
  alokasi_jkn: boolean;
  kamar_id: number;
  kamar_nama: string;
  unit_id: number;
  unit_nama: string;
  unit_jenis: string;
  kelas_id: number;
  kelas_nama: string;
  peruntukan_jk: "L" | "P" | "CAMPUR";
  peruntukan_usia: "DEWASA" | "ANAK" | "BAYI" | "CAMPUR";
  is_isolasi: boolean;
  jenis_isolasi: JenisIsolasi | null;
  kris_status: string;
  kebersihan: "MENUNGGU" | "PROSES" | null;
  /** Hanya bila diminta dengan permintaan_id. */
  masalah?: string[];
  sesuai_unit?: boolean;
  sesuai_kelas?: boolean;
  /** Bed sedang dipilih petugas di dialog admisi/pindah/alokasi (tahanan ± 5 menit). */
  ditahan_pengguna_id?: number | null;
  ditahan_oleh?: string | null;
};

export type JenisKebersihan = "RUTIN" | "TERMINAL" | "ISOLASI";
export type TugasKebersihan = {
  id: number;
  tempat_tidur_id: number;
  jenis: JenisKebersihan;
  status: "MENUNGGU" | "PROSES" | "SELESAI" | "BATAL";
  kotor_at: string;
  mulai_at: string | null;
  selesai_at: string | null;
  petugas_nama: string | null;
  catatan: string | null;
  bed_kode: string;
  kamar_id: number;
  kamar_nama: string;
  is_isolasi: number;
  jenis_isolasi: JenisIsolasi | null;
  unit_id: number;
  unit_nama: string;
  menit_kotor: number;
  ada_antrean: string | null;
  /** Ada pasien menunggu bed di ruang ini → dahulukan. */
  prioritas: boolean;
};

export type FilterPulang = "SEMUA" | "HARI_INI" | "ORDER" | "TANPA_ESTIMASI";
export type RencanaPulang = {
  kunjungan_id: number;
  no_registrasi: string;
  waktu_mulai: string | null;
  waktu_daftar: string;
  unit_id: number;
  unit_nama: string;
  pasien_id: number;
  no_rm: string | null;
  pasien_nama: string;
  rahasia?: boolean;
  jenis_kelamin: "L" | "P";
  tanggal_lahir: string | null;
  bed_nama: string | null;
  penjamin_nama: string;
  penjamin_jenis: string;
  dokter_nama: string | null;
  estimasi_pulang: string | null;
  estimasi_sumber: "DPJP" | "MPP" | "PERAWAT" | null;
  order_pulang_at: string | null;
  keluar_ruang_at: string | null;
  catatan: string | null;
  mpp_status: string | null;
  mpp_los: number | null;
  los_hari: number;
  estimasi_los_total: number | null;
  lewat_estimasi: boolean;
};

export type Metrik = {
  periode: { dari: string; sampai: string };
  kebersihan: { jumlah: number; turnaround_rata: number | null; turnaround_median: number | null; respon_rata: number | null; durasi_rata: number | null };
  permintaan: {
    jumlah: number;
    tunggu_rata: number | null;
    tunggu_median: number | null;
    per_sumber: { sumber: SumberPermintaan; jumlah: number; tunggu_rata: number | null; tunggu_median: number | null }[];
  };
  pulang: {
    jumlah: number;
    sebelum_siang: number;
    persen_sebelum_siang: number | null;
    dengan_order: number;
    order_ke_keluar_rata: number | null;
    order_ke_keluar_median: number | null;
    dengan_estimasi: number;
    persen_tepat_estimasi: number | null;
  };
};

// ---------------------------------------------------------------------------
// Label & warna
// ---------------------------------------------------------------------------
export const LABEL_SUMBER: Record<SumberPermintaan, string> = {
  IGD: "IGD",
  RAWAT_JALAN: "Rawat Jalan",
  OK: "Kamar Operasi",
  ELEKTIF: "Elektif / terjadwal",
  RUJUKAN_MASUK: "Rujukan masuk",
  PINDAH_RUANG: "Pindah ruang",
};
export const PRIORITAS: Record<Prioritas, { label: string; tone: Tone; keterangan: string }> = {
  CITO: { label: "Cito", tone: "danger", keterangan: "Segera, mengancam nyawa" },
  SEGERA: { label: "Segera", tone: "warning", keterangan: "Perlu bed hari ini" },
  ELEKTIF: { label: "Elektif", tone: "info", keterangan: "Admisi terjadwal" },
};
export const LABEL_ISOLASI: Record<JenisIsolasi, string> = {
  AIRBORNE: "Airborne",
  DROPLET: "Droplet",
  KONTAK: "Kontak",
  IMUNOKOMPROMI: "Imunokompromi (isolasi protektif)",
};
export const STATUS_PERMINTAAN: Record<StatusPermintaan, { label: string; tone: Tone }> = {
  MENUNGGU: { label: "Menunggu bed", tone: "warning" },
  DIALOKASIKAN: { label: "Bed dipesan", tone: "accent" },
  SELESAI: { label: "Sudah masuk", tone: "success" },
  BATAL: { label: "Batal", tone: "danger" },
};
export const LABEL_JENIS_KEBERSIHAN: Record<JenisKebersihan, string> = {
  RUTIN: "Rutin",
  TERMINAL: "Terminal (pasca pasien keluar)",
  ISOLASI: "Dekontaminasi isolasi",
};
export const STATUS_KEBERSIHAN = {
  MENUNGGU: { label: "Kotor — menunggu", tone: "warning" },
  PROSES: { label: "Sedang dibersihkan", tone: "info" },
  SELESAI: { label: "Selesai — siap", tone: "success" },
  BATAL: { label: "Ditutup", tone: "neutral" },
} as const satisfies Record<TugasKebersihan["status"], { label: string; tone: Tone }>;
export const LABEL_SUMBER_ESTIMASI: Record<NonNullable<RencanaPulang["estimasi_sumber"]>, string> = { DPJP: "DPJP", MPP: "MPP", PERAWAT: "Perawat" };

/** 75 → "1 j 15 m"; 2900 → "2 h 0 j". */
export function durasiMenit(menit: number | null | undefined, kosong = "-") {
  if (menit == null || !Number.isFinite(menit)) return kosong;
  const m = Math.max(0, Math.round(menit));
  if (m < 60) return `${m} m`;
  if (m < 1440) return `${Math.floor(m / 60)} j ${m % 60} m`;
  return `${Math.floor(m / 1440)} h ${Math.floor((m % 1440) / 60)} j`;
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------
export const bedKeys = {
  all: ["bed"] as const,
  okupansi: ["bed", "okupansi"] as const,
  permintaan: (p: object) => ["bed", "permintaan", p] as const,
  permintaanDetail: (id: number | null) => ["bed", "permintaan-detail", id] as const,
  tempatTidur: (p: object) => ["bed", "tempat-tidur", p] as const,
  kebersihan: (p: object) => ["bed", "kebersihan", p] as const,
  pulang: (p: object) => ["bed", "rencana-pulang", p] as const,
  metrik: (p: object) => ["bed", "metrik", p] as const,
};

export const useOkupansi = () => useQuery({ queryKey: bedKeys.okupansi, queryFn: ({ signal }) => api.get<Okupansi>("/bed/okupansi", undefined, signal), refetchInterval: 60_000 });

export const usePermintaanList = (p: { status: string; q: string; unit_id: string }) =>
  useQuery({
    queryKey: bedKeys.permintaan(p),
    queryFn: ({ signal }) => api.get<Permintaan[]>("/bed/permintaan", { status: p.status || undefined, q: p.q || undefined, unit_id: p.unit_id || undefined }, signal),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });

export const usePermintaan = (id: number | null) =>
  useQuery({ queryKey: bedKeys.permintaanDetail(id), queryFn: ({ signal }) => api.get<Permintaan>(`/bed/permintaan/${id}`, undefined, signal), enabled: Boolean(id) });

export const useTempatTidur = (p: { status?: BedStatus; unit_id?: number | null; permintaan_id?: number | null }, enabled = true) =>
  useQuery({
    queryKey: bedKeys.tempatTidur(p),
    queryFn: ({ signal }) => api.get<TempatTidur[]>("/bed/tempat-tidur", { status: p.status, unit_id: p.unit_id ?? undefined, permintaan_id: p.permintaan_id ?? undefined }, signal),
    enabled,
  });

export const useKebersihan = (p: { status: "AKTIF" | "SELESAI"; unit_id: string; tanggal: string }) =>
  useQuery({
    queryKey: bedKeys.kebersihan(p),
    queryFn: ({ signal }) => api.get<TugasKebersihan[]>("/bed/kebersihan", { status: p.status, unit_id: p.unit_id || undefined, tanggal: p.status === "SELESAI" ? p.tanggal : undefined }, signal),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });

export const useRencanaPulang = (p: { filter: FilterPulang; unit_id: string }) =>
  useQuery({
    queryKey: bedKeys.pulang(p),
    queryFn: ({ signal }) => api.get<RencanaPulang[]>("/bed/rencana-pulang", { filter: p.filter, unit_id: p.unit_id || undefined }, signal),
    placeholderData: keepPreviousData,
    refetchInterval: 120_000,
  });

export const useMetrik = (p: { dari: string; sampai: string }) =>
  useQuery({ queryKey: bedKeys.metrik(p), queryFn: ({ signal }) => api.get<Metrik>("/bed/metrik", p, signal), enabled: Boolean(p.dari && p.sampai && p.sampai >= p.dari) });

/** Satu mutasi generik untuk seluruh aksi modul bed; semua data bed & rawat inap dimuat ulang. */
export function useBedAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "put"; path: string; body?: unknown }) => api[method]<unknown>(path, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: bedKeys.all });
      qc.invalidateQueries({ queryKey: ["rawat-inap"] });
      qc.invalidateQueries({ queryKey: ["mpp"] });
    },
  });
}
