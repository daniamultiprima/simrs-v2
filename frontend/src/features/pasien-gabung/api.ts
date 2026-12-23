/**
 * HOOK DATA GABUNG PASIEN GANDA (MPI) — /api/v1/pasien-gabung
 */
"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { ID, Umur } from "@/lib/types";

export type PasienRingkas = {
  id: ID;
  no_rm: string;
  nik: string | null;
  no_bpjs: string | null;
  no_identitas_lain: string | null;
  ihs_number: string | null;
  nama: string;
  jenis_kelamin: "L" | "P";
  tanggal_lahir: string | null;
  tempat_lahir: string | null;
  nama_ibu: string | null;
  no_hp: string | null;
  alamat: string | null;
  is_rahasia: number | boolean;
  is_meninggal: number | boolean;
  jumlah_kunjungan: number;
  kunjungan_terakhir: string | null;
  created_at: string;
  umur: Umur | null;
};

export type Kandidat = {
  kunci: string;
  skor: number;
  alasan: string[];
  kemiripan_nama: number;
  saran_tetap_id: ID;
  a: PasienRingkas;
  b: PasienRingkas;
};

export type Peringatan = { kode: string; pesan: string; wajib?: boolean; blokir?: boolean };
export type Pilihan = "TETAP" | "GABUNG" | "KEDUANYA";

export type PasienBanding = PasienRingkas &
  Record<string, unknown> & {
    kontak: { nama: string; hubungan: string; no_hp: string | null }[];
    referensi: { tabel: string; kolom: string; jumlah: number }[];
    kunjungan_aktif: { id: ID; no_registrasi: string; jenis: string; status: string; unit_nama: string }[];
  };

export type Banding = {
  a: PasienBanding;
  b: PasienBanding;
  grup_field: { kode: string; label: string; kolom: string[] }[];
  pilihan_bawaan_a_tetap: Record<string, Pilihan>;
  pilihan_bawaan_b_tetap: Record<string, Pilihan>;
  peringatan: Peringatan[];
  skor: number;
  alasan: string[];
};

export type GabungInput = {
  pasien_tetap_id: ID;
  pasien_gabung_id: ID;
  pilihan: Record<string, Pilihan>;
  alasan: string;
  konfirmasi: string[];
};

export type GabungHasil = {
  log_id: ID;
  pasien_tetap_id: ID;
  pasien_gabung_id: ID;
  no_rm_tetap: string;
  no_rm_gabung: string;
  dipindah: Record<string, number>;
  bentrok: { tabel: string; aksi: string }[];
  peringatan: string[];
};

export type RiwayatGabung = {
  id: ID;
  pasien_tetap_id: ID;
  pasien_gabung_id: ID;
  no_rm_tetap: string;
  no_rm_gabung: string;
  nama_tetap: string;
  nama_gabung: string | null;
  alasan: string;
  oleh: string | null;
  created_at: string;
};

export type RiwayatGabungDetail = RiwayatGabung & {
  snapshot_tetap: Record<string, unknown>;
  snapshot_gabung: Record<string, unknown>;
  hasil: Record<string, unknown>;
  pilihan: Record<string, string> | null;
  pemindahan: { tabel: Record<string, number>; bentrok: { tabel: string; aksi: string }[] } | null;
  peringatan: Peringatan[] | null;
};

export function useKandidatGanda(params: { pasien_id?: ID; q?: string; page?: number; limit?: number }) {
  return useQuery({
    queryKey: ["pasien-gabung", "kandidat", params],
    queryFn: ({ signal }) => api.list<Kandidat>("/pasien-gabung/kandidat", params, signal),
    placeholderData: keepPreviousData,
  });
}

export function useBanding(a: ID | null, b: ID | null) {
  return useQuery({
    queryKey: ["pasien-gabung", "banding", a, b],
    queryFn: ({ signal }) => api.get<Banding>("/pasien-gabung/banding", { a, b }, signal),
    enabled: Boolean(a && b && a !== b),
    retry: false,
  });
}

export function useRiwayatGabung(params: { q?: string; page?: number }) {
  return useQuery({
    queryKey: ["pasien-gabung", "riwayat", params],
    queryFn: ({ signal }) => api.list<RiwayatGabung>("/pasien-gabung/riwayat", params, signal),
    placeholderData: keepPreviousData,
  });
}

export function useRiwayatGabungDetail(id: ID | null) {
  return useQuery({
    queryKey: ["pasien-gabung", "riwayat", "detail", id],
    queryFn: ({ signal }) => api.get<RiwayatGabungDetail>(`/pasien-gabung/riwayat/${id}`, undefined, signal),
    enabled: Boolean(id),
  });
}

export function useGabungPasien() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: GabungInput) => api.post<GabungHasil>("/pasien-gabung", data),
    onSuccess: () => {
      // Data perbandingan pasangan yang baru digabung tidak di-refetch: duplikatnya sudah nonaktif
      // sehingga refetch selalu 409 "sudah digabung" (dialog sempat menampilkan galat sebelum pindah halaman).
      qc.invalidateQueries({ queryKey: ["pasien-gabung"], predicate: (q) => q.queryKey[1] !== "banding" });
      qc.invalidateQueries({ queryKey: ["pasien"] });
      qc.invalidateQueries({ queryKey: ["kunjungan"] });
    },
  });
}

export function useBukanGanda() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { a: ID; b: ID; alasan?: string }) => api.post("/pasien-gabung/bukan-ganda", data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["pasien-gabung", "kandidat"] }),
  });
}

/** Nama tabel → label ramah untuk ringkasan data yang ikut dipindah. */
export const LABEL_TABEL: Record<string, string> = {
  kunjungan: "Kunjungan",
  antrean: "Antrean",
  resep: "Resep",
  surat: "Surat keterangan",
  rujukan: "Rujukan",
  consent: "Persetujuan tindakan",
  pasien_kontak: "Keluarga / penanggung jawab",
  lampiran: "Dokumen / lampiran",
  portal_booking: "Booking portal",
  portal_sesi: "Sesi portal pasien",
  imunisasi: "Imunisasi",
  surveilans_kasus: "Kasus surveilans",
  bpjs_dokumen: "Dokumen BPJS (SEP, rujukan)",
  bpjs_booking: "Booking JKN",
  ambulans_order: "Order ambulans",
  jenazah: "Jenazah",
  odonto_pemeriksaan: "Odontogram",
  rm_berkas: "Berkas RM fisik",
  piutang: "Piutang",
  kontrak_peserta: "Kepesertaan kontrak",
  satusehat_resource: "Sinkron SATUSEHAT",
  tte_dokumen: "Dokumen TTE",
  pembayaran_online: "Pembayaran online",
};
