/**
 * Hook & tipe data Bridging BPJS (VClaim 2.0, Antrean Online, Aplicares, Mapping).
 * Semua memanggil backend /api/v1/bpjs/... — kredensial tidak pernah sampai ke browser.
 */
"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";

export type PesertaBpjs = {
  noKartu: string;
  nik: string;
  nama: string;
  jenisKelamin?: string;
  tglLahir: string;
  noMR?: string | null;
  noTelp?: string | null;
  status: string;
  aktif: boolean;
  jenisPeserta: string;
  hakKelas: string;
  kodeHakKelas?: string;
  faskes: string;
  kodeFaskes?: string;
  prolanis?: string | null;
  cob?: string | null;
  raw?: Record<string, unknown>;
};

/** Satu rujukan dari VClaim (bentuk ringkas yang dipakai di UI). */
export type RujukanBpjs = {
  noKunjungan: string;
  tglKunjungan: string;
  provPerujuk?: { kode: string; nama: string };
  poliRujukan?: { kode: string; nama: string };
  diagnosa?: { kode: string; nama: string };
  pelayanan?: { kode: string; nama: string };
  keluhan?: string;
  peserta?: { noKartu: string; nama: string };
};

export type DokumenBpjs = {
  id: number;
  jenis: "SEP" | "RUJUKAN_KELUAR" | "RUJUKAN_KHUSUS" | "SURAT_KONTROL" | "SPRI" | "PRB" | "LPK" | "PENGAJUAN_SEP";
  nomor: string;
  kunjungan_id: number | null;
  no_kartu: string | null;
  tanggal: string | null;
  status: "AKTIF" | "DIUBAH" | "DIHAPUS";
  created_at: string;
  pasien_nama?: string | null;
  no_rm?: string | null;
  no_registrasi?: string | null;
  payload?: Record<string, unknown> | null;
  respons?: Record<string, unknown> | null;
  unit_nama?: string | null;
  tanggal_lahir?: string | null;
  jenis_kelamin?: string | null;
};

/** Integrasi belum aktif / belum lengkap? (untuk menampilkan callout ke Konsol Sistem) */
export const isIntegrasiOff = (e: unknown) => e instanceof ApiError && (e.code === "INTEGRASI_NONAKTIF" || e.status === 503);

/** Hari ini format YYYY-MM-DD (zona waktu browser). */
export function hariIni() {
  return tglGeser(0);
}

/**
 * Tanggal lokal (zona waktu browser) digeser `hari` hari, format YYYY-MM-DD.
 * Jangan memakai toISOString() — itu tanggal UTC (pukul 00.00–06.59 WIB masih "kemarin").
 */
export function tglGeser(hari: number) {
  const d = new Date();
  d.setDate(d.getDate() + hari);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function useMappingStatus() {
  return useQuery({ queryKey: ["bpjs", "mapping-status"], queryFn: () => api.get<{ poli: { total: number; terisi: number }; dokter: { total: number; terisi: number }; aplicares_ruang: number }>("/bpjs/mapping/status") });
}

export function useDokumenBpjs(params: { jenis?: string; q?: string; page?: number; kunjungan_id?: number }, opts: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: ["bpjs", "dokumen", params], queryFn: ({ signal }) => api.list<DokumenBpjs>("/bpjs/dokumen", params, signal), enabled: opts.enabled ?? true });
}

/** Jalankan query BPJS sesuai permintaan (tidak otomatis) — dipakai halaman pencarian. */
export function useBpjsQuery<T>(key: unknown[], path: string, query: Record<string, string | number | undefined> | null) {
  return useQuery({
    queryKey: ["bpjs", ...key, query],
    queryFn: ({ signal }) => api.get<T>(path, query ?? undefined, signal),
    enabled: Boolean(query),
    retry: false,
  });
}

// =============================================================================
// GERBANG & KEPATUHAN BIOMETRIK SEP — /api/v1/sep-biometrik (P1-12)
// =============================================================================
export type ModeBiometrik = "NONAKTIF" | "PERINGATAN" | "BLOKIR";
export type KeputusanBiometrik = "LOLOS" | "PERINGATAN" | "PENGECUALIAN" | "DIBLOKIR" | "TIDAK_WAJIB";
export type StatusBiometrik = "VALID" | "BELUM" | "GAGAL_CEK" | "TIDAK_DICEK";

export type PengaturanBiometrik = { mode: ModeBiometrik; wajib_ri: boolean; wajib_rj: boolean; poli_rj: string[]; umur_min: number; kecuali_igd: boolean };
/** Kode alasan pengecualian → label (dari server, sumber tunggal). */
export type AlasanBiometrik = Record<string, string>;

export type AgregatBiometrik = { total: number; wajib: number; valid: number; pengecualian: number; peringatan: number; diblokir: number; kepatuhan: number | null };
export type LaporanBiometrik = {
  periode: { dari: string; sampai: string };
  ringkas: AgregatBiometrik;
  per_hari: (AgregatBiometrik & { tanggal: string })[];
  per_loket: (AgregatBiometrik & { pengguna_id: number | null; petugas: string | null; unit: string | null })[];
  per_alasan: { alasan_kode: string; label: string; n: number }[];
};
export type LogBiometrik = {
  id: number;
  created_at: string;
  /** Disamarkan server, mis. "0001*****7890". */
  no_kartu: string;
  no_sep: string | null;
  jns_pelayanan: "1" | "2";
  poli_bpjs: string | null;
  umur: number | null;
  wajib: 0 | 1;
  status_biometrik: StatusBiometrik;
  pesan_bpjs: string | null;
  mode: ModeBiometrik;
  keputusan: KeputusanBiometrik;
  alasan_kode: string | null;
  alasan_teks: string | null;
  alasan_label: string | null;
  pasien_nama: string | null;
  no_rm: string | null;
  petugas: string | null;
  unit: string | null;
};
export type CekBiometrik = { mode: ModeBiometrik; wajib: boolean; umur: number | null; status: StatusBiometrik; pesan: string | null; keputusan_tanpa_alasan: KeputusanBiometrik; alasan: AlasanBiometrik };
export type CekBiometrikParams = { kunjungan_id?: number; noka: string; tgl: string; jns: "1" | "2"; poli?: string };

export const KEPUTUSAN_BIOMETRIK: Record<KeputusanBiometrik, { label: string; tone: "success" | "warning" | "danger" | "info" | "neutral" }> = {
  LOLOS: { label: "Tervalidasi", tone: "success" },
  PENGECUALIAN: { label: "Pengecualian", tone: "info" },
  PERINGATAN: { label: "Tanpa validasi", tone: "warning" },
  DIBLOKIR: { label: "Diblokir", tone: "danger" },
  TIDAK_WAJIB: { label: "Tidak wajib", tone: "neutral" },
};
export const STATUS_BIOMETRIK: Record<StatusBiometrik, string> = { VALID: "Sudah validasi", BELUM: "Belum validasi", GAGAL_CEK: "Tidak dapat dicek", TIDAK_DICEK: "Tidak dicek" };
export const MODE_BIOMETRIK: Record<ModeBiometrik, { label: string; keterangan: string }> = {
  NONAKTIF: { label: "Nonaktif", keterangan: "Status biometrik tidak dicek; SEP tetap dicatat untuk laporan." },
  PERINGATAN: { label: "Peringatan", keterangan: "SEP tetap terbit tanpa validasi, tetapi tercatat sebagai tidak patuh di laporan." },
  BLOKIR: { label: "Blokir", keterangan: "SEP ditolak sampai peserta validasi biometrik, kecuali petugas mengisi alasan pengecualian." },
};

export function usePengaturanBiometrik(opts: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ["bpjs", "biometrik", "pengaturan"],
    queryFn: () => api.get<PengaturanBiometrik & { _alasan: AlasanBiometrik }>("/sep-biometrik/pengaturan"),
    enabled: opts.enabled ?? true,
    staleTime: 60_000,
  });
}

export function useSimpanPengaturanBiometrik() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: PengaturanBiometrik) => api.put<PengaturanBiometrik>("/sep-biometrik/pengaturan", body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["bpjs", "biometrik"] }),
  });
}

export function useLaporanBiometrik(p: { dari: string; sampai: string }, opts: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ["bpjs", "biometrik", "laporan", p],
    queryFn: ({ signal }) => api.get<LaporanBiometrik>("/sep-biometrik/laporan", p, signal),
    enabled: opts.enabled ?? true,
    placeholderData: keepPreviousData,
  });
}

export function useDaftarBiometrik(p: { dari: string; sampai: string; keputusan?: string; page: number; limit?: number }, opts: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ["bpjs", "biometrik", "daftar", p],
    queryFn: ({ signal }) => api.list<LogBiometrik>("/sep-biometrik/daftar", p, signal),
    enabled: opts.enabled ?? true,
    placeholderData: keepPreviousData,
  });
}

/** Pratinjau gerbang biometrik untuk form SEP (tidak dicatat server). `null` = belum siap dicek. */
export function useCekBiometrik(p: CekBiometrikParams | null) {
  return useQuery({
    queryKey: ["bpjs", "biometrik", "cek", p],
    queryFn: ({ signal }) => api.get<CekBiometrik>("/sep-biometrik/cek", p ?? undefined, signal),
    enabled: Boolean(p),
    retry: false,
    staleTime: 30_000,
  });
}
