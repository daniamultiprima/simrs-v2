/**
 * Hook data modul Rujukan & Kompetensi Layanan RS.
 */
"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type Arah = "KELUAR" | "MASUK";
export type StatusRujukan = "DIBUAT" | "DIKIRIM" | "DITUNDA" | "DITERIMA" | "DITOLAK" | "SELESAI" | "BATAL";
export type AlasanRujukan = "KOMPETENSI" | "SARANA" | "TENAGA" | "TEMPAT_TIDUR" | "PERMINTAAN_PASIEN" | "LAINNYA";

export const ALASAN_LABEL: Record<AlasanRujukan, string> = {
  KOMPETENSI: "Kompetensi layanan tidak tersedia",
  SARANA: "Sarana / alat tidak tersedia",
  TENAGA: "Tenaga medis tidak tersedia",
  TEMPAT_TIDUR: "Tempat tidur penuh",
  PERMINTAAN_PASIEN: "Permintaan pasien / keluarga",
  LAINNYA: "Lainnya",
};
export const STATUS_RUJUKAN: Record<StatusRujukan, { label: string; tone: "warning" | "info" | "danger" | "success" | "neutral" }> = {
  DIBUAT: { label: "Dibuat", tone: "neutral" },
  DIKIRIM: { label: "Dikirim", tone: "warning" },
  DITUNDA: { label: "Ditunda (stabilisasi)", tone: "info" },
  DITERIMA: { label: "Diterima", tone: "info" },
  DITOLAK: { label: "Ditolak", tone: "danger" },
  SELESAI: { label: "Selesai", tone: "success" },
  BATAL: { label: "Batal", tone: "neutral" },
};
export const STATUS_NEXT: Record<StatusRujukan, StatusRujukan[]> = {
  DIBUAT: ["DIKIRIM", "DITERIMA", "DITOLAK", "BATAL"],
  DIKIRIM: ["DITUNDA", "DITERIMA", "DITOLAK", "BATAL"],
  DITUNDA: ["DITERIMA", "DITOLAK", "BATAL"],
  DITERIMA: ["SELESAI", "BATAL"],
  DITOLAK: [],
  SELESAI: [],
  BATAL: [],
};

export type Rujukan = {
  id: number;
  no_rujukan: string;
  arah: Arah;
  jenis: "RUJUKAN" | "RUJUK_BALIK";
  kunjungan_id: number | null;
  pasien_id: number;
  faskes_kode: string | null;
  faskes_nama: string;
  faskes_tipe: "FKTP" | "FKRTL" | "LAINNYA";
  poli_tujuan: string | null;
  alasan: AlasanRujukan;
  kompetensi_kelompok: string | null;
  diagnosa_kode: string | null;
  diagnosa_teks: string | null;
  diagnosa_nama?: string | null;
  ringkasan_klinis: string | null;
  pemeriksaan_penunjang: string | null;
  terapi: string | null;
  kondisi_saat_dirujuk: string | null;
  transportasi: string | null;
  pendamping: string | null;
  tanggal_rujukan: string;
  status: StatusRujukan;
  alasan_status: string | null;
  stabilisasi?: string | null;
  no_rujukan_bpjs: string | null;
  satusehat_id: string | null;
  dokter_id: number | null;
  dokter_nama?: string | null;
  dokter_sip?: string | null;
  no_rm: string;
  pasien_nama: string;
  jenis_kelamin: "L" | "P";
  tanggal_lahir: string;
  nik: string | null;
  no_bpjs: string | null;
  pasien_alamat: string | null;
  no_registrasi: string | null;
  no_sep: string | null;
  unit_nama: string | null;
  peringatan?: string | null;
  // Rujuk ke RS lain dari kunjungan (migrasi 818)
  tipe_bpjs?: TipeBpjs | null;
  gawat_darurat?: number | boolean;
  poli_tujuan_kode?: string | null;
  sarana_tujuan?: string | null;
  tgl_rencana_kunjungan?: string | null;
  kondisi_stabil?: number | boolean | null;
  tindakan_stabilisasi?: string | null;
  ttv_dirujuk?: TtvDirujuk | null;
  kontak_tujuan_nama?: string | null;
  kontak_tujuan_waktu?: string | null;
  persetujuan?: "SETUJU" | "DARURAT" | null;
  persetujuan_nama?: string | null;
  persetujuan_hubungan?: string | null;
  bpjs_dibuat_at?: string | null;
  bpjs_berlaku_sampai?: string | null;
  kunjungan_jenis?: "RJ" | "IGD" | "RI" | null;
};

export type TipeBpjs = "PENUH" | "PARTIAL" | "RUJUK_BALIK";
export const TIPE_BPJS_LABEL: Record<TipeBpjs, string> = { PENUH: "BPJS — rujukan penuh", PARTIAL: "BPJS — rujukan partial", RUJUK_BALIK: "BPJS — rujuk balik ke FKTP" };
export type TtvDirujuk = { waktu?: string | null; sistolik?: number | null; diastolik?: number | null; nadi?: number | null; respirasi?: number | null; suhu?: number | null; spo2?: number | null; gcs?: number | null; kesadaran?: string | null };

/** Isian awal rujukan keluar dari RME kunjungan (GET /rujukan/draf-klinis/:kid). */
export type DrafKlinis = {
  diagnosa_kode: string | null;
  diagnosa_teks: string | null;
  ringkasan_klinis: string | null;
  pemeriksaan_penunjang: string | null;
  terapi: string | null;
  kondisi_saat_dirujuk: string | null;
  ttv_dirujuk: TtvDirujuk | null;
  gawat_darurat: boolean;
  kunjungan: { id: number; jenis: "RJ" | "IGD" | "RI"; status: string; unit_nama: string; dokter_id: number | null; penjamin_jenis: string; no_sep: string | null; no_bpjs: string | null; jenis_kelamin: "L" | "P"; pasien_id: number; jkn: boolean; jns_pelayanan_bpjs: "1" | "2" };
  rujukan_ada: { id: number; no_rujukan: string; status: StatusRujukan; faskes_nama: string; no_rujukan_bpjs: string | null; tanggal_rujukan: string }[];
};
export function useDrafKlinis(kunjunganId: number, enabled = true) {
  return useQuery({ queryKey: ["rujukan", "draf", kunjunganId], queryFn: () => api.get<DrafKlinis>(`/rujukan/draf-klinis/${kunjunganId}`), enabled: enabled && Boolean(kunjunganId), staleTime: 0 });
}

export type HasilBpjs = { id: number; no_rujukan: string; status: StatusRujukan; no_rujukan_bpjs: string | null; bpjs_dibuat_at: string | null; bpjs_berlaku_sampai: string | null; tgl_rencana_kunjungan: string | null };
/** Nomor rujukan keluar BPJS (VClaim) untuk rujukan lokal: terbit / perbarui / hapus. */
export function useBpjsRujukan() {
  const qc = useQueryClient();
  const selesai = () => qc.invalidateQueries({ queryKey: rujukanKeys.all });
  return {
    terbit: useMutation({ mutationFn: ({ id, ...b }: { id: number; tgl_rencana_kunjungan?: string | null; catatan?: string | null }) => api.post<HasilBpjs>(`/rujukan/${id}/bpjs`, b), onSuccess: selesai }),
    ubah: useMutation({ mutationFn: ({ id, ...b }: { id: number; tgl_rencana_kunjungan?: string | null; catatan?: string | null }) => api.put<HasilBpjs>(`/rujukan/${id}/bpjs`, b), onSuccess: selesai }),
    hapus: useMutation({ mutationFn: (id: number) => api.delete<HasilBpjs>(`/rujukan/${id}/bpjs`), onSuccess: selesai }),
  };
}

export const rujukanKeys = { all: ["rujukan"] as const };

export function useRujukanList(params: Record<string, string | number | undefined>, opts: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: ["rujukan", "list", params], queryFn: () => api.list<Rujukan>("/rujukan", params), placeholderData: keepPreviousData, enabled: opts.enabled ?? true });
}
export function useRujukan(id: number) {
  return useQuery({ queryKey: ["rujukan", "detail", id], queryFn: () => api.get<Rujukan>(`/rujukan/${id}`), enabled: Boolean(id) });
}
export function useSaveRujukan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id?: number; data: Record<string, unknown> }) => (id ? api.patch<Rujukan>(`/rujukan/${id}`, data) : api.post<Rujukan>("/rujukan", data)),
    onSuccess: () => qc.invalidateQueries({ queryKey: rujukanKeys.all }),
  });
}
export function useStatusRujukan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status, alasan, stabilisasi }: { id: number; status: StatusRujukan; alasan?: string; stabilisasi?: string }) => api.post<Rujukan>(`/rujukan/${id}/status`, { status, alasan, stabilisasi }),
    onSuccess: () => qc.invalidateQueries({ queryKey: rujukanKeys.all }),
  });
}

export type Kompetensi = {
  id: number;
  kelompok: string;
  kode_satusehat: string | null;
  tingkat: "DASAR" | "MADYA" | "UTAMA" | "PARIPURNA";
  no_penetapan: string | null;
  berlaku_sampai: string | null;
  keterangan: string | null;
  aktif: number;
  status_berlaku: "BERLAKU" | "SEGERA_BERAKHIR" | "KEDALUWARSA";
  rujukan_keluar_setahun: number;
};
export function useKompetensiProfil() {
  return useQuery({
    queryKey: ["rujukan", "kompetensi"],
    queryFn: () =>
      api.get<{ rumah_sakit: { nama: string; kode_rs: string; kelas_transisi: string }; ringkas: Record<Kompetensi["tingkat"], number>; rows: Kompetensi[] }>("/rujukan/kompetensi-profil"),
  });
}
