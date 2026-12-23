/**
 * API JADWAL IMUNISASI — /api/v1/imunisasi/jadwal/*, /riwayat-luar, /kipi, /kartu (migrasi 807).
 * Jadwal rutin: KMK HK.01.07/MENKES/1098/2024; rekomendasi IDAI hanya opsional.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";
import { imnKeys } from "./api";

export type StatusSlot = "SELESAI" | "JATUH_TEMPO" | "TERLAMBAT" | "AKAN_DATANG" | "LEWAT_USIA" | "TIDAK_TERCATAT";
export type KategoriJadwal = "WAJIB_NASIONAL" | "KEJAR" | "IDAI_OPSIONAL";
export type KelompokJadwal = "DASAR" | "BADUTA" | "BIAS" | "LAINNYA";
export type StatusKelengkapan = "LENGKAP" | "LENGKAP_TERLAMBAT" | "DALAM_PROSES" | "BELUM_LENGKAP" | "TIDAK_ADA";

export type DosisTidakSah = { id: number | null; sumber: "RS" | "LUAR" | "BBL" | null; tanggal: string; alasan: string[] };
export type SlotJadwal = {
  jadwal_id: number | null;
  kode: string;
  vaksin_kode: string;
  dosis_ke: number;
  label: string;
  kategori: KategoriJadwal;
  kelompok: KelompokJadwal;
  syarat: string;
  usia_label: string;
  status: StatusSlot;
  tgl_rekomendasi: string;
  tgl_batas: string;
  tgl_maks: string | null;
  tgl_paling_awal: string | null;
  tgl_jatuh_tempo: string | null;
  dapat_diberi_sekarang: boolean;
  kejar: boolean;
  menunggu_dosis_sebelumnya: boolean;
  perlu_ulang?: boolean;
  sumber_regulasi: string | null;
  dosis_tidak_sah: DosisTidakSah[];
  pemberian: { id: number | null; sumber: "RS" | "LUAR" | "BBL"; tanggal: string; usia_hari: number; tepat_waktu: boolean; peringatan: string[] } | null;
};
export type Kelengkapan = { status: StatusKelengkapan; batas_usia: string; jumlah: number; selesai: number; kurang: { kode: string; label: string; status: StatusSlot }[]; tanggal_lengkap: string | null };
export type RiwayatLuar = { id: number; pasien_id: number; vaksin_id: number; vaksin_kode: string; vaksin_nama: string; dosis_ke: number; tanggal: string; tempat: string | null; sumber: string; no_batch: string | null; catatan: string | null };
export type Kipi = {
  id: number;
  imunisasi_id: number;
  pasien_id: number;
  onset: string;
  gejala: string[];
  gejala_lain: string | null;
  suhu: string | number | null;
  klasifikasi: "NON_SERIUS" | "SERIUS";
  kriteria_serius: string[];
  tindakan: string | null;
  outcome: string;
  dilaporkan_ke: string | null;
  dilaporkan_at: string | null;
  no_laporan: string | null;
  nakes_id: number | null;
  nakes_nama: string | null;
  catatan: string | null;
  vaksin_kode: string;
  vaksin_nama: string;
  dosis_ke: number;
  waktu_imunisasi: string;
  no_batch: string;
  no_rm: string;
  pasien_nama: string;
  tanggal_lahir: string | null;
  dibuat_oleh_nama: string | null;
};
export type StatusJadwal = {
  pasien: { id: number; no_rm: string; nama: string; tanggal_lahir: string | null; jenis_kelamin: "L" | "P" | null; nama_ibu: string | null };
  tersedia: boolean;
  alasan?: string;
  hari_ini?: string;
  usia_hari?: number;
  usia_bulan?: number;
  anak?: boolean;
  pengaturan?: { je_endemis: boolean; sertakan_bias: boolean; sertakan_idai: boolean };
  items?: SlotJadwal[];
  ringkasan?: Record<StatusSlot, number>;
  idl?: Kelengkapan;
  baduta?: Kelengkapan;
  kejar?: { kode: string; label: string; status: StatusSlot; dapat_diberi_sekarang: boolean; tgl_paling_awal: string; menunggu_dosis_sebelumnya: boolean }[];
  dosis_tidak_sah?: (DosisTidakSah & { vaksin_kode: string; dosis_ke: number; label: string })[];
  riwayat_luar: RiwayatLuar[];
  kipi: Kipi[];
};
export type Definisi = {
  id: number;
  kode: string;
  vaksin_kode: string;
  vaksin_nama: string | null;
  dosis_ke: number;
  label: string;
  usia_rek_bulan: number;
  usia_rek_hari: number;
  usia_min_hari: number;
  usia_maks_hari: number | null;
  interval_min_hari: number | null;
  jendela_hari: number;
  kategori: KategoriJadwal;
  kelompok: KelompokJadwal;
  syarat: "SEMUA" | "ENDEMIS_JE" | "PEREMPUAN";
  aktif: number;
  urutan: number;
  sumber_regulasi: string | null;
  catatan: string | null;
};
export type PengaturanJadwal = {
  je_endemis: boolean;
  sertakan_bias: boolean;
  sertakan_idai: boolean;
  pengingat_aktif: boolean;
  pengingat_hari_sebelum: number;
  pengingat_terlambat: boolean;
  usia_maks_bulan: number;
  pengingat_terakhir: string | null;
};
export type BarisWorklist = {
  pasien_id: number;
  no_rm: string;
  nama: string;
  tanggal_lahir: string;
  jenis_kelamin: "L" | "P" | null;
  nama_ibu: string | null;
  no_hp: string | null;
  usia_bulan: number;
  kunjungan_terakhir: string | null;
  idl: StatusKelengkapan;
  terlambat: number;
  jatuh_tempo: string;
  dosis: { kode: string; label: string; status: StatusSlot; kategori: KategoriJadwal; tgl_jatuh_tempo: string; tgl_batas: string; perlu_ulang: boolean }[];
};
export type Worklist = { hari_ini: string; dari: string; sampai: string; status: string[]; usia_maks_bulan: number; diperiksa: number; rows: BarisWorklist[] };
export type KartuImunisasi = {
  rs: string | null;
  pasien: StatusJadwal["pasien"];
  tersedia: boolean;
  dosis: { sumber: "RS" | "LUAR"; id: number; tanggal: string; vaksin_kode: string; vaksin_nama: string; dosis_ke: number; no_batch: string | null; tempat: string | null; petugas: string | null; terlapor_satusehat: boolean; sah: boolean }[];
  idl: Kelengkapan | null;
  baduta: Kelengkapan | null;
  berikutnya: { label: string; status: StatusSlot; tgl_jatuh_tempo: string | null }[];
  dicetak: string;
};
export type ReferensiKipi = { gejala: Record<string, string>; kriteria_serius: Record<string, string>; gejala_waspada: string[] };

export const STATUS_SLOT: Record<StatusSlot, { label: string; tone: Tone; cls: string }> = {
  SELESAI: { label: "Selesai", tone: "success", cls: "border-success/40 bg-success-soft" },
  JATUH_TEMPO: { label: "Jatuh tempo", tone: "warning", cls: "border-warning/50 bg-warning-soft" },
  TERLAMBAT: { label: "Terlambat — kejar", tone: "danger", cls: "border-danger/40 bg-danger-soft" },
  AKAN_DATANG: { label: "Akan datang", tone: "neutral", cls: "border-border bg-surface" },
  LEWAT_USIA: { label: "Lewat batas usia", tone: "neutral", cls: "border-border bg-surface-2 opacity-70" },
  TIDAK_TERCATAT: { label: "Tidak tercatat", tone: "info", cls: "border-info/40 bg-info-soft" },
};
export const STATUS_KELENGKAPAN: Record<StatusKelengkapan, { label: string; tone: Tone }> = {
  LENGKAP: { label: "Lengkap", tone: "success" },
  LENGKAP_TERLAMBAT: { label: "Lengkap (terlambat)", tone: "info" },
  DALAM_PROSES: { label: "Dalam proses", tone: "primary" },
  BELUM_LENGKAP: { label: "Belum lengkap", tone: "danger" },
  TIDAK_ADA: { label: "-", tone: "neutral" },
};
export const LABEL_KATEGORI: Record<KategoriJadwal, string> = { WAJIB_NASIONAL: "Wajib nasional", KEJAR: "Kejar", IDAI_OPSIONAL: "Rekomendasi IDAI (opsional)" };
export const LABEL_KELOMPOK: Record<KelompokJadwal, string> = { DASAR: "Imunisasi dasar (< 12 bulan)", BADUTA: "Lanjutan baduta (< 24 bulan)", BIAS: "BIAS (sekolah)", LAINNYA: "Lainnya" };
export const SUMBER_LUAR: Record<string, string> = { BUKU_KIA: "Buku KIA", SATUSEHAT: "SATUSEHAT Mobile", SURAT_KETERANGAN: "Surat keterangan", LAINNYA: "Lainnya" };
export const OUTCOME_KIPI: Record<string, string> = {
  SEMBUH: "Sembuh",
  SEMBUH_GEJALA_SISA: "Sembuh dengan gejala sisa",
  MEMBAIK: "Membaik",
  BELUM_SEMBUH: "Belum sembuh",
  MENINGGAL: "Meninggal",
  TIDAK_DIKETAHUI: "Tidak diketahui",
};
export const TUJUAN_LAPOR_KIPI: Record<string, string> = {
  PUSKESMAS: "Puskesmas",
  DINKES_KAB_KOTA: "Dinas Kesehatan Kab/Kota",
  DINKES_PROVINSI: "Dinas Kesehatan Provinsi",
  KEAMANAN_VAKSIN: "Aplikasi Keamanan Vaksin (Kemenkes)",
  LAINNYA: "Lainnya",
};

export const jdwKeys = {
  all: ["imunisasi", "jadwal"] as const,
  pasien: (id: number, o: Record<string, unknown> = {}) => ["imunisasi", "jadwal", "pasien", id, o] as const,
  worklist: (p: Record<string, unknown>) => ["imunisasi", "jadwal", "worklist", p] as const,
  definisi: ["imunisasi", "jadwal", "definisi"] as const,
  pengaturan: ["imunisasi", "jadwal", "pengaturan"] as const,
  kipi: (p: Record<string, unknown>) => ["imunisasi", "kipi", p] as const,
  kipiRef: ["imunisasi", "kipi", "referensi"] as const,
  kartu: (id: number) => ["imunisasi", "kartu", id] as const,
};

export function useJadwalPasien(pasienId: number | null, o: { idai?: boolean } = {}) {
  return useQuery({
    queryKey: jdwKeys.pasien(pasienId ?? 0, o),
    queryFn: ({ signal }) => api.get<StatusJadwal>(`/imunisasi/jadwal/pasien/${pasienId}`, o.idai === undefined ? undefined : { idai: o.idai ? 1 : 0 }, signal),
    enabled: Boolean(pasienId),
  });
}
export function useWorklist(p: { dari: string; sampai: string; status?: string; unit_id?: number | null; q?: string; usia_maks_bulan?: number | "" }) {
  return useQuery({
    queryKey: jdwKeys.worklist(p),
    queryFn: ({ signal }) =>
      api.get<Worklist>("/imunisasi/jadwal/worklist", { dari: p.dari, sampai: p.sampai, status: p.status || undefined, unit_id: p.unit_id || undefined, q: p.q || undefined, usia_maks_bulan: p.usia_maks_bulan || undefined }, signal),
    placeholderData: keepPreviousData,
  });
}
export function useDefinisi() {
  return useQuery({ queryKey: jdwKeys.definisi, queryFn: ({ signal }) => api.get<Definisi[]>("/imunisasi/jadwal/definisi", undefined, signal) });
}
export function usePengaturanJadwal() {
  return useQuery({ queryKey: jdwKeys.pengaturan, queryFn: ({ signal }) => api.get<PengaturanJadwal>("/imunisasi/jadwal/pengaturan", undefined, signal) });
}
export function useKipiList(p: { dari: string; sampai: string; klasifikasi?: string; belum_dilaporkan?: boolean }) {
  return useQuery({
    queryKey: jdwKeys.kipi(p),
    queryFn: ({ signal }) => api.get<Kipi[]>("/imunisasi/kipi", { dari: p.dari, sampai: p.sampai, klasifikasi: p.klasifikasi || undefined, belum_dilaporkan: p.belum_dilaporkan ? 1 : undefined }, signal),
    placeholderData: keepPreviousData,
  });
}
export function useKipiRef() {
  return useQuery({ queryKey: jdwKeys.kipiRef, queryFn: ({ signal }) => api.get<ReferensiKipi>("/imunisasi/kipi/referensi", undefined, signal), staleTime: Infinity });
}
export function useKipiImunisasi(imunisasiId: number | null) {
  return useQuery({ queryKey: ["imunisasi", "kipi", "imunisasi", imunisasiId ?? 0], queryFn: ({ signal }) => api.get<Kipi[]>(`/imunisasi/${imunisasiId}/kipi`, undefined, signal), enabled: Boolean(imunisasiId) });
}
export function useKartuImunisasi(pasienId: number) {
  return useQuery({ queryKey: jdwKeys.kartu(pasienId), queryFn: ({ signal }) => api.get<KartuImunisasi>(`/imunisasi/kartu/${pasienId}`, undefined, signal), enabled: pasienId > 0 });
}
/** Mutasi umum modul jadwal — menyegarkan semua cache imunisasi. */
export function useJadwalAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "patch" | "put" | "delete"; path: string; body?: unknown }) => api[method]<unknown>(path, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: imnKeys.all }),
  });
}

/** Usia (bulan) → "8 bl" / "2 th 3 bl". */
export const labelUsiaBulan = (bulan: number) => (bulan >= 24 ? `${Math.floor(bulan / 12)} th ${bulan % 12} bl` : `${bulan} bl`);
