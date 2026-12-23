"use client";

/**
 * Hook & tipe data PENJAMINAN LANJUTAN (ANALISIS-GAP-2026-NOV N1-09, N2-03 s.d. N2-06):
 * JKN tertunda (peserta nonaktif sementara), kasus KLL/kecelakaan kerja, plafon bawaan
 * multi-penjamin, dan klaim alat bantu kesehatan non-INA-CBG. Backend: /kontrak/penjaminan/...
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export const penjaminanKeys = { all: ["penjaminan"] as const };

/** Aksi tulis penjaminan → segarkan cache penjaminan, kunjungan, tagihan & kontrak. */
export function usePenjaminanMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method, path, body }: { method: "post" | "patch" | "put"; path: string; body?: unknown }) => api[method]<unknown>(path, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: penjaminanKeys.all });
      qc.invalidateQueries({ queryKey: ["kunjungan"] });
      qc.invalidateQueries({ queryKey: ["billing"] });
      qc.invalidateQueries({ queryKey: ["kontrak"] });
    },
  });
}

// ---- JKN tertunda --------------------------------------------------------------------
export type StatusJknTertunda = "MENUNGGU" | "AKTIF_KEMBALI" | "DIKONVERSI" | "TIDAK_AKTIF" | "BATAL";
export const STATUS_JKN: Record<StatusJknTertunda, { label: string; tone: "warning" | "info" | "success" | "neutral" | "danger" }> = {
  MENUNGGU: { label: "Menunggu reaktivasi", tone: "warning" },
  AKTIF_KEMBALI: { label: "Aktif kembali", tone: "info" },
  DIKONVERSI: { label: "Dikonversi ke JKN", tone: "success" },
  TIDAK_AKTIF: { label: "Tidak aktif", tone: "danger" },
  BATAL: { label: "Batal", tone: "neutral" },
};
export type JknTertunda = {
  id: number;
  kunjungan_id: number;
  pasien_id: number;
  no_kartu: string;
  jenis_peserta: string | null;
  keterangan_status: string | null;
  tanggal_nonaktif: string;
  batas_layanan: string;
  dinsos_tujuan: string | null;
  status: StatusJknTertunda;
  surat_no: string | null;
  surat_tanggal: string | null;
  tanggal_aktif: string | null;
  konversi_at: string | null;
  riwayat_penjamin_id: number | null;
  catatan: string | null;
  alasan_tutup: string | null;
  created_at: string;
  no_rm: string;
  pasien_nama: string;
  nik: string | null;
  tanggal_lahir: string | null;
  jenis_kelamin: "L" | "P" | null;
  alamat: string | null;
  no_registrasi: string;
  kunjungan_jenis: "RJ" | "IGD" | "RI";
  waktu_daftar: string;
  kunjungan_status: string;
  no_sep: string | null;
  unit_nama: string | null;
  penjamin_nama: string;
  penjamin_jenis: string;
  sisa_hari: number;
  tagihan_status: string | null;
  tagihan_total: number | null;
};
export type SuratJknTertunda = JknTertunda & { surat_oleh_nama: string | null; diagnosis: { kode: string; nama: string | null; tipe: string }[] };
export type SepBackdate = { noKartu: string; tglSep: string; jnsPelayanan: "1" | "2"; jnsPengajuan: "1"; keterangan: string };

export function useJknTertundaList(params: Record<string, string | number | undefined>) {
  return useQuery({
    queryKey: [...penjaminanKeys.all, "jkn", params],
    queryFn: ({ signal }) => api.list<JknTertunda>("/kontrak/penjaminan/jkn-tertunda", params, signal),
    placeholderData: keepPreviousData,
  });
}
export function useJknTertundaRingkasan() {
  return useQuery({
    queryKey: [...penjaminanKeys.all, "jkn", "ringkasan"],
    queryFn: ({ signal }) => api.get<{ menunggu: number; aktif_kembali: number; lewat_batas: number; batas_14_hari: number }>("/kontrak/penjaminan/jkn-tertunda/ringkasan", undefined, signal),
  });
}
export function useJknTertundaKunjungan(kunjunganId: number | null | undefined, enabled = true) {
  return useQuery({
    queryKey: [...penjaminanKeys.all, "jkn", "kunjungan", kunjunganId],
    queryFn: ({ signal }) => api.get<JknTertunda | null>(`/kontrak/penjaminan/jkn-tertunda/kunjungan/${kunjunganId}`, undefined, signal),
    enabled: Boolean(kunjunganId) && enabled,
  });
}

// ---- Kasus KLL / kecelakaan kerja --------------------------------------------------------
export type JenisKasus = "KLL" | "KK" | "KLL_KK";
export type StatusKasus = "AKTIF" | "KLAIM_DIAJUKAN" | "SELESAI" | "DITOLAK" | "BATAL";
export const JENIS_KASUS: Record<JenisKasus, string> = { KLL: "Kecelakaan lalu lintas", KK: "Kecelakaan kerja", KLL_KK: "KLL sekaligus kecelakaan kerja" };
export const PROGRAM_KK: Record<string, string> = { BPJS_TK: "BPJS Ketenagakerjaan (JKK/PLKK)", TASPEN: "Taspen (JKK ASN)", ASABRI: "Asabri (TNI/Polri)" };
export const STATUS_KASUS: Record<StatusKasus, { label: string; tone: "info" | "warning" | "success" | "danger" | "neutral" }> = {
  AKTIF: { label: "Berjalan", tone: "info" },
  KLAIM_DIAJUKAN: { label: "Klaim diajukan", tone: "warning" },
  SELESAI: { label: "Selesai", tone: "success" },
  DITOLAK: { label: "Ditolak", tone: "danger" },
  BATAL: { label: "Batal", tone: "neutral" },
};
export type Kasus = {
  id: number;
  no_kasus: string;
  pasien_id: number;
  kunjungan_id: number | null;
  jenis: JenisKasus;
  tanggal_kejadian: string;
  lokasi: string | null;
  kronologi: string | null;
  no_lp: string | null;
  tanggal_lp: string | null;
  instansi_polisi: string | null;
  no_gl_jr: string | null;
  tanggal_gl_jr: string | null;
  program_kk: "BPJS_TK" | "TASPEN" | "ASABRI" | null;
  nama_perusahaan: string | null;
  alamat_perusahaan: string | null;
  no_kepesertaan: string | null;
  no_laporan_tahap1: string | null;
  tanggal_laporan_tahap1: string | null;
  no_surat_jaminan: string | null;
  tanggal_surat_jaminan: string | null;
  tenggat_klaim: string | null;
  status: StatusKasus;
  catatan: string | null;
  no_rm: string;
  pasien_nama: string;
  no_registrasi: string | null;
  sisa_hari: number | null;
  jumlah_kunjungan: number;
};
export function useKasusList(params: Record<string, string | number | undefined>) {
  return useQuery({
    queryKey: [...penjaminanKeys.all, "kasus", params],
    queryFn: ({ signal }) => api.list<Kasus>("/kontrak/penjaminan/kasus", params, signal),
    placeholderData: keepPreviousData,
  });
}
export function useKasusRingkasan() {
  return useQuery({
    queryKey: [...penjaminanKeys.all, "kasus", "ringkasan"],
    queryFn: ({ signal }) => api.get<{ berjalan: number; lewat_tenggat: number; tenggat_30_hari: number }>("/kontrak/penjaminan/kasus/ringkasan", undefined, signal),
  });
}

// ---- Alat bantu kesehatan ------------------------------------------------------------
export const KATEGORI_ALAT: Record<string, string> = {
  KACAMATA: "Kacamata",
  ALAT_BANTU_DENGAR: "Alat bantu dengar",
  PROTESA_GERAK: "Protesa alat gerak",
  PROTESA_GIGI: "Protesa gigi",
  KORSET: "Korset tulang belakang",
  COLLAR_NECK: "Collar neck",
  KRUK: "Kruk",
  LAINNYA: "Lainnya",
};
export type JenisAlat = {
  id: number;
  kode: string;
  nama: string;
  kategori: string;
  frekuensi_bulan: number;
  syarat_resep_spesialis: number;
  spesialis_syarat: string | null;
  syarat_lain: string | null;
  aktif: number;
  plafon: Record<"1" | "2" | "3", number | null>;
};
export type TahapKlaim = "BELUM_FINAL" | "SIAP_DIAJUKAN" | "DIAJUKAN" | "INVOICE_SEBAGIAN" | "INVOICE_DIBAYAR" | "BATAL" | "DITOLAK";
export const TAHAP_KLAIM: Record<TahapKlaim, { label: string; tone: "warning" | "info" | "success" | "danger" | "neutral" }> = {
  BELUM_FINAL: { label: "Tagihan belum final", tone: "warning" },
  SIAP_DIAJUKAN: { label: "Siap diajukan", tone: "info" },
  DIAJUKAN: { label: "Diajukan (invoice)", tone: "info" },
  INVOICE_SEBAGIAN: { label: "Dibayar sebagian", tone: "warning" },
  INVOICE_DIBAYAR: { label: "Dibayar", tone: "success" },
  BATAL: { label: "Batal", tone: "neutral" },
  DITOLAK: { label: "Ditolak BPJS", tone: "danger" },
};
export type KlaimAlat = {
  id: number;
  no_klaim: string;
  kunjungan_id: number;
  pasien_id: number;
  jenis_id: number;
  kelas_hak: "1" | "2" | "3";
  no_sep: string | null;
  no_kartu: string | null;
  dokter_peresep_id: number | null;
  tanggal_resep: string;
  spesifikasi: string | null;
  harga: number;
  plafon: number;
  nilai_klaim: number;
  selisih_pasien: number;
  tanggal_serah: string | null;
  tagihan_id: number | null;
  status: "TERCATAT" | "DISERAHKAN" | "DITOLAK" | "BATAL";
  alasan: string | null;
  jenis_nama: string;
  kategori: string;
  no_rm: string;
  pasien_nama: string;
  no_registrasi: string;
  unit_nama: string | null;
  dokter_nama: string | null;
  no_tagihan: string | null;
  tagihan_status: string | null;
  no_invoice: string | null;
  invoice_status: string | null;
  tahap_klaim: TahapKlaim;
};
export function useJenisAlat(semua = false) {
  return useQuery({
    queryKey: [...penjaminanKeys.all, "alat", "jenis", semua],
    queryFn: ({ signal }) => api.get<JenisAlat[]>("/kontrak/penjaminan/alat-bantu/jenis", semua ? { semua: 1 } : undefined, signal),
  });
}
export function useKlaimAlatList(params: Record<string, string | number | undefined>) {
  return useQuery({
    queryKey: [...penjaminanKeys.all, "alat", "klaim", params],
    queryFn: ({ signal }) => api.list<KlaimAlat>("/kontrak/penjaminan/alat-bantu", params, signal),
    placeholderData: keepPreviousData,
  });
}
export type PengaturanAlat = { penjamin_id: number | null; penjamin_nama?: string | null; penjamin_jenis?: string | null; penjamin_aktif?: number | null };
export function usePengaturanAlat(enabled = true) {
  return useQuery({
    queryKey: [...penjaminanKeys.all, "alat", "pengaturan"],
    queryFn: ({ signal }) => api.get<PengaturanAlat>("/kontrak/penjaminan/alat-bantu/pengaturan", undefined, signal),
    enabled,
  });
}

// ---- Plafon bawaan multi-penjamin ---------------------------------------------------------
export type PlafonCob = { id?: number; penjamin_id: number; penjamin_nama?: string; jenis_kasus: "KLL" | "KK" | "LAINNYA"; plafon: number; keterangan: string | null };
export function usePlafonCob(enabled = true) {
  return useQuery({
    queryKey: [...penjaminanKeys.all, "plafon-cob"],
    queryFn: ({ signal }) => api.get<PlafonCob[]>("/kontrak/penjaminan/plafon-cob", undefined, signal),
    enabled,
  });
}
