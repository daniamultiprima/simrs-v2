"use client";

/**
 * Hook data modul SDM & Penggajian (React Query).
 * Semua endpoint di bawah /api/v1/sdm/* dan /api/v1/penggajian/*.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import type { Option } from "@/lib/types";

type Q = Record<string, string | number | boolean | undefined | null>;

/** GET data biasa (tanpa paginasi). `enabled` otomatis false bila path null. */
export function useSdmGet<T>(path: string | null, query?: Q, opts: { staleTime?: number } = {}) {
  return useQuery({
    queryKey: ["sdm", path, query],
    queryFn: ({ signal }) => api.get<T>(path!, query as Record<string, string>, signal),
    enabled: Boolean(path),
    staleTime: opts.staleTime ?? 15_000,
  });
}

/**
 * GET daftar berpaginasi. Data lama hanya dipertahankan saat berpindah halaman/filter pada path yang SAMA —
 * bila path berganti (mis. pindah tab master), baris resource lain tidak boleh dirender dengan kolom resource baru.
 */
export function useSdmList<T>(path: string | null, query?: Q) {
  return useQuery({
    queryKey: ["sdm", path, "list", query],
    queryFn: ({ signal }) => api.list<T>(path!, query as Record<string, string>, signal),
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === path ? keepPreviousData(prev) : undefined),
    enabled: Boolean(path),
  });
}

/**
 * Mutasi umum: setelah sukses, semua query SDM/penggajian disegarkan & toast tampil.
 *   const m = useSdmMutation(); m.mutate({ method: "post", path: "/sdm/cuti", body, pesan: "Cuti diajukan" })
 */
export function useSdmMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ method, path, body }: { method: "post" | "patch" | "put" | "delete"; path: string; body?: unknown; pesan?: string }) => {
      if (method === "delete") return api.delete<unknown>(path, body);
      return api[method]<unknown>(path, body);
    },
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ["sdm"] });
      if (v.pesan) toast.success(v.pesan);
    },
    onError: (e) => toastGagal(e),
  });
}

/** Opsi dropdown sederhana (cache 5 menit). */
export function useOptions(path: string, query?: Q) {
  return useQuery({
    queryKey: ["sdm-opsi", path, query],
    queryFn: () => api.get<Option<number | string>[]>(path, query as Record<string, string>),
    staleTime: 5 * 60_000,
  });
}

// ---------------------------------------------------------------- tipe data
export type Pegawai = {
  id: number;
  nip: string;
  nik: string | null;
  nama: string;
  nama_lengkap: string;
  gelar_depan: string | null;
  gelar_belakang: string | null;
  jenis_kelamin: "L" | "P";
  tempat_lahir: string | null;
  tanggal_lahir: string | null;
  agama: string | null;
  status_kawin: string | null;
  ptkp: string;
  npwp: string | null;
  no_hp: string | null;
  email: string | null;
  alamat: string | null;
  bank_nama: string | null;
  bank_rekening: string | null;
  bank_atas_nama: string | null;
  no_bpjs_kes: string | null;
  no_bpjs_tk: string | null;
  ikut_bpjs_kes: number;
  ikut_bpjs_tk: number;
  ikut_jp: number;
  status_kepegawaian: string;
  tanggal_masuk: string;
  tanggal_keluar: string | null;
  alasan_keluar: string | null;
  unit_id: number | null;
  jabatan_id: number | null;
  grade_id: number | null;
  atasan_pegawai_id: number | null;
  nakes_id: number | null;
  pengguna_id: number | null;
  aktif: number;
  unit_nama?: string | null;
  jabatan_nama?: string | null;
  grade_nama?: string | null;
  atasan_nama?: string | null;
  nakes_nama?: string | null;
  pengguna_username?: string | null;
};

export type PegawaiDetail = Pegawai & {
  riwayat: { id: number; jenis: string; tanggal: string; unit_nama: string | null; jabatan_nama: string | null; grade_nama: string | null; status: string | null; no_sk: string | null; keterangan: string | null }[];
  pendidikan: { id: number; jenjang: string; institusi: string; jurusan: string | null; tahun_lulus: number | null; no_ijazah: string | null }[];
  keluarga: { id: number; nama: string; hubungan: string; nik: string | null; tanggal_lahir: string | null; is_tanggungan: number }[];
  kredensial: Kredensial[];
  saran_ptkp: string;
};

export type Kredensial = {
  id: number;
  pegawai_id: number;
  pegawai_nama?: string;
  nip?: string;
  unit_nama?: string | null;
  jenis: string;
  nomor: string;
  instansi: string | null;
  tempat_praktik: string | null;
  tanggal_terbit: string | null;
  berlaku_sampai: string | null;
  sisa_hari: number | null;
  keterangan: string | null;
};

export type Cuti = {
  id: number;
  pegawai_id: number;
  pegawai_nama: string;
  nip: string;
  unit_nama: string | null;
  jenis_nama: string;
  tanggal_mulai: string;
  tanggal_selesai: string;
  jumlah_hari: number;
  alasan: string;
  pengganti_nama: string | null;
  status: string;
  disetujui_nama: string | null;
  catatan_persetujuan: string | null;
  created_at: string;
};

export type Lembur = {
  id: number;
  pegawai_id: number;
  pegawai_nama: string;
  nip: string;
  unit_nama: string | null;
  tanggal: string;
  jam_mulai: string;
  jam_selesai: string;
  durasi_menit: number;
  jenis_hari: "KERJA" | "LIBUR";
  alasan: string;
  status: string;
  upah: number | null;
  disetujui_nama: string | null;
  periode_id: number | null;
  /** Status periode gaji yang memuat lembur ini (DIKUNCI = sudah dibayar). */
  periode_status?: string | null;
  periode_tahun?: number | null;
  periode_bulan?: number | null;
};

export type Shift = { id: number; kode: string; nama: string; jam_mulai: string | null; jam_selesai: string | null; is_libur: number; warna: string };
export type SaldoCuti = { jenis_cuti_id: number; nama: string; kuota: number; terpakai: number; menunggu: number };
