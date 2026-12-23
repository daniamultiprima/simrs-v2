/**
 * Hook & tipe SERTIFIKAT MEDIS PENYEBAB KEMATIAN (SMPK, N2-10). Backend: backend/src/modules/smpk/module.js
 */
"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { StatusAntrian } from "@/features/satusehat/api";

export type Baris = "a" | "b" | "c" | "d" | "II";
export type SatuanInterval = "a" | "mo" | "wk" | "d" | "h" | "min";
export type YaTidak = "YA" | "TIDAK" | "TIDAK_TAHU";
export type Penyebab = {
  id?: number;
  baris: Baris;
  teks: string;
  icd10_kode: string | null;
  interval_nilai: number | null;
  interval_satuan: SatuanInterval | null;
  interval_teks: string | null;
  interval_tidak_diketahui: boolean;
  verifikasi_kode?: string | null;
  verifikasi_display?: string | null;
};
export type Eksternal = { tanggal: string | null; deskripsi: string | null; tempat: string | null; tempat_lain: string | null };
export type Janin = {
  kembar: YaTidak | null; lahir_mati: YaTidak | null; lama_hidup_jam: number | null; waktu_lahir: string | null; berat_lahir: number | null;
  usia_kehamilan: number | null; usia_ibu: number | null; kondisi_ibu: string | null; kondisi_ibu_lain: string | null;
};
export type Perempuan = { hamil_1th: YaTidak | null; kondisi: string | null; berkontribusi: YaTidak | null };
export type Lain = {
  operasi: YaTidak; tanggal_operasi: string | null; alasan_operasi: string | null; autopsi_digunakan: YaTidak | null;
  dasar: { rekam_medis: boolean; pemeriksaan_luar: boolean; autopsi_forensik: boolean; autopsi_klinis: boolean; lainnya: string | null };
};
export type SmpkInput = {
  kunjungan_id: number; dokter_id: number; tanggal: string; surat_id?: number | null; waktu_meninggal: string; tempat_meninggal: string;
  tempat_alamat: string | null; tempat_kelurahan_kode: string | null; doa: boolean; pemeriksa_jenazah_id: number | null; cara_kematian: string;
  cara_kematian_lain: string | null; eksternal: Eksternal | null; janin: Janin | null; perempuan: Perempuan | null; lain: Lain; penyebab: Penyebab[];
};
export type SmpkDetail = Omit<SmpkInput, "doa"> & {
  id: number; surat_id: number; no_surat: string; pasien_id: number; doa: number | boolean; no_rm: string; nik: string | null; pasien_nama: string;
  jenis_kelamin: "L" | "P"; tanggal_lahir: string; jam_lahir: string | null; tempat_lahir: string | null; alamat: string | null; agama: string | null;
  kewarganegaraan: string | null; jenis_identitas_lain: string | null; ihs_number: string | null; no_registrasi: string; unit_nama: string; dokter_nama: string;
  no_sip: string | null; pemeriksa_nama: string | null; nik_sementara: string | null; created_at: string;
  satusehat: { composition_id: string | null; terkunci: boolean; antrean: { status: StatusAntrian; last_error: string | null; prasyarat: string[] | null; catatan: string[] | null; terkirim_at: string | null } | null };
};
export type SmpkRow = {
  id: number; surat_id: number; no_surat: string; kunjungan_id: number; waktu_meninggal: string; tempat_meninggal: string; cara_kematian: string; cara_label: string;
  doa: number; no_rm: string; pasien_nama: string; jenis_kelamin: string; dokter_nama: string; satusehat_status: StatusAntrian | null; penyebab_dasar: string | null;
};
export type SmpkOpsi = {
  tempat_meninggal: Record<string, string>; cara_kematian: Record<string, string>; cara_eksternal: string[]; tempat_kejadian: Record<string, string>;
  kondisi_ibu: Record<string, string>; kondisi_hamil: Record<string, string>; satuan_interval: Record<SatuanInterval, string>; ya_tidak: Record<YaTidak, string>;
};
export type Prafill = {
  kunjungan: {
    id: number; no_registrasi: string; jenis: string; status: string; waktu_daftar: string; waktu_selesai: string | null; cara_pulang: string | null; dokter_id: number | null;
    unit_nama: string; pasien_id: number; no_rm: string; nama: string; nik: string | null; jenis_kelamin: "L" | "P"; tanggal_lahir: string; jam_lahir: string | null;
    is_meninggal: number; tanggal_meninggal: string | null; jenis_identitas_lain: string | null; ihs_number: string | null;
  };
  diagnosa: { kode: string; nama: string; tipe: string }[];
  doa_triase: boolean;
  smpk_ada: number | null;
  surat_lama: { id: number; no_surat: string; tanggal: string; dokter_id: number; data: Record<string, string | null> } | null;
};

export const useSmpkOpsi = () => useQuery({ queryKey: ["smpk", "opsi"], queryFn: () => api.get<SmpkOpsi>("/smpk/opsi"), staleTime: 60 * 60_000 });
export const useSmpkList = (q: { dari: string; sampai: string; q: string; page: number }) =>
  useQuery({ queryKey: ["smpk", "list", q], queryFn: () => api.list<SmpkRow>("/smpk", { ...q, limit: 20 }), placeholderData: keepPreviousData });
export const useSmpk = (id: number | null) => useQuery({ queryKey: ["smpk", "detail", id], queryFn: () => api.get<SmpkDetail>(`/smpk/${id}`), enabled: Boolean(id) });
export const usePrafill = (kunjunganId: number | null, suratId: number | null) =>
  useQuery({ queryKey: ["smpk", "prafill", kunjunganId, suratId], queryFn: () => api.get<Prafill>("/smpk/prafill", { kunjungan_id: kunjunganId ?? undefined, surat_id: suratId ?? undefined }), enabled: Boolean(kunjunganId) });

export function useSmpkMutation<TVar, TRes = unknown>(fn: (v: TVar) => Promise<TRes>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: ["smpk"] }) });
}

/** Umur saat meninggal (hari & tahun) — sama dengan aturan server (smpk.schema.js). */
export function umurSaat(tanggalLahir: string, jamLahir: string | null, waktu: string) {
  const lahir = new Date(`${tanggalLahir.slice(0, 10)}T${jamLahir ? jamLahir.slice(0, 8) : "00:00:00"}`);
  const mati = new Date(waktu.replace(" ", "T"));
  const ms = mati.getTime() - lahir.getTime();
  return { ms, hari: Math.floor(ms / 86_400_000), jam: ms / 3_600_000, tahun: ms / 86_400_000 / 365.25 };
}
