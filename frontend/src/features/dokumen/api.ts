"use client";

/**
 * Data dokumen cetak tambahan (backend modules/dokumen → /api/v1/dokumen/...).
 */
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type Umur = { tahun: number; bulan: number; hari: number; teks: string };

export type IdentitasKunjungan = {
  id: number;
  no_registrasi: string;
  jenis: "RJ" | "IGD" | "RI";
  status: string;
  waktu_daftar: string;
  waktu_mulai: string | null;
  waktu_selesai: string | null;
  cara_masuk: string | null;
  cara_pulang: string | null;
  keadaan_pulang: string | null;
  perujuk: string | null;
  no_rujukan: string | null;
  no_kartu: string | null;
  no_sep: string | null;
  keluhan_utama: string | null;
  pasien_id: number;
  no_rm: string;
  nik: string | null;
  pasien_nama: string;
  jenis_kelamin: "L" | "P";
  tempat_lahir: string | null;
  tanggal_lahir: string;
  alergi: string | null;
  golongan_darah: string | null;
  rhesus: string | null;
  agama: string | null;
  pekerjaan: string | null;
  pendidikan: string | null;
  status_kawin: string | null;
  alamat: string | null;
  rt: string | null;
  rw: string | null;
  no_hp: string | null;
  nama_ibu: string | null;
  kelurahan: string | null;
  kecamatan: string | null;
  kabupaten: string | null;
  unit_nama: string;
  penjamin_nama: string;
  penjamin_jenis: string;
  kelas_nama: string | null;
  dokter_nama: string | null;
  dokter_sip: string | null;
  dokter_spesialisasi: string | null;
  umur: Umur;
};

export type GelangData = {
  kunjungan_id: number;
  no_registrasi: string;
  jenis: string;
  no_rm: string;
  nik: string | null;
  pasien_nama: string;
  jenis_kelamin: "L" | "P";
  tanggal_lahir: string;
  umur: Umur;
  bayi: boolean;
  nama_ibu: string | null;
  unit_nama: string;
  dokter_nama: string | null;
  golongan_darah: string | null;
  alergi: string | null;
  risiko_jatuh: { skala: string; skor: number; kategori: string | null; waktu: string } | null;
  dnr: { keputusan: string; waktu: string } | null;
};

export type LabelSpesimen = {
  order: { id: number; no_order: string; jenis: string; prioritas: "RUTIN" | "CITO"; status: string; waktu_order: string; waktu_sampel: string | null; unit_tujuan: string; unit_asal: string; dokter_pengirim: string | null };
  pasien: { no_rm: string; nama: string; jenis_kelamin: "L" | "P"; tanggal_lahir: string; umur: Umur; no_registrasi: string };
  tabung: { kode: string; wadah: string; warna: string; tutup: string; pemeriksaan: string[]; urutan: number; barcode: string }[];
};

export type Ttv = {
  id: number;
  waktu: string;
  sistolik: number | null;
  diastolik: number | null;
  nadi: number | null;
  respirasi: number | null;
  suhu: number | string | null;
  spo2: number | null;
  oksigen_tambahan: number;
  kesadaran: string | null;
  gcs_e: number | null;
  gcs_v: number | null;
  gcs_m: number | null;
  skala_nyeri: number | null;
  berat_badan: number | string | null;
  gula_darah: string | null;
  catatan: string | null;
  petugas_nama: string | null;
  news2: { skor: number; risiko: string | null; lengkap: boolean } | null;
};

export type ObservasiPartograf = {
  id: number;
  waktu: string;
  petugas_nama: string | null;
  kala?: string;
  djj?: number;
  pembukaan?: number;
  penurunan?: string;
  his_frekuensi?: number;
  his_durasi?: number;
  ketuban?: string;
  molase?: string;
  oksitosin?: string;
  td_ibu?: string;
  nadi_ibu?: number;
  suhu_ibu?: number;
  perdarahan?: number;
  catatan?: string;
};

export type RingkasanMasukKeluar = {
  kunjungan: IdentitasKunjungan & { cara_masuk_label: string | null; cara_pulang_label: string | null; keadaan_pulang_label: string | null };
  kunjungan_asal: { no_registrasi: string; jenis: string; waktu_daftar: string; unit_nama: string } | null;
  penanggung: { nama: string; hubungan: string; no_hp: string | null; alamat: string | null } | null;
  riwayat_ruang: { masuk_at: string; keluar_at: string | null; alasan_pindah: string | null; bed_kode: string; kamar_nama: string; ruang_nama: string; kelas_nama: string; hari: number }[];
  diagnosa: { icd10_kode: string; nama: string | null; tipe: string; kasus: string }[];
  prosedur: { icd9_kode: string; nama: string | null; waktu: string; dokter_nama: string | null }[];
  tanggal_masuk: string | null;
  tanggal_keluar: string | null;
  lama_dirawat: number | null;
};

export type Formularium = {
  jenis: string;
  /** FORMULARIUM_RS = hanya obat yang ditetapkan KFT; MASTER = seluruh barang aktif (formularium belum ditetapkan / ALKES / BMHP). */
  sumber: "FORMULARIUM_RS" | "MASTER";
  total: number;
  terpotong: boolean;
  items: { kode: string; nama: string; nama_generik: string | null; bentuk: string | null; kekuatan: string | null; satuan: string; golongan: string; is_fornas: number; is_kronis: number; kfa_kode: string | null; status_formularium: "FORMULARIUM" | "RESTRIKSI" | "NON_FORMULARIUM" | null; restriksi_indikasi: string | null }[];
};

export const useGelang = (id: number) => useQuery({ queryKey: ["dokumen", "gelang", id], queryFn: () => api.get<GelangData>(`/dokumen/gelang/${id}`) });
export const useLabelSpesimen = (id: number) => useQuery({ queryKey: ["dokumen", "label-spesimen", id], queryFn: () => api.get<LabelSpesimen>(`/dokumen/label-spesimen/${id}`) });
export const useObservasi = (id: number, q: { dari?: string; sampai?: string }) =>
  useQuery({ queryKey: ["dokumen", "observasi", id, q], queryFn: () => api.get<{ kunjungan: IdentitasKunjungan; ttv: Ttv[] }>(`/dokumen/observasi/${id}`, q) });
export const usePartograf = (id: number) =>
  useQuery({
    queryKey: ["dokumen", "partograf", id],
    queryFn: () =>
      api.get<{ kunjungan: IdentitasKunjungan; obstetri: { gravida: number | null; para: number | null; abortus: number | null; hpht: string | null; hpl: string | null; usia_kehamilan: number | null }; observasi: ObservasiPartograf[] }>(
        `/dokumen/partograf/${id}`,
      ),
  });
export const useRingkasanMasukKeluar = (id: number) => useQuery({ queryKey: ["dokumen", "rm1", id], queryFn: () => api.get<RingkasanMasukKeluar>(`/dokumen/ringkasan-masuk-keluar/${id}`) });
export const useFormularium = (q: Record<string, string | undefined>) => useQuery({ queryKey: ["dokumen", "formularium", q], queryFn: () => api.get<Formularium>("/dokumen/formularium", q) });

/** Buka halaman cetak di tab baru. */
export const bukaCetak = (path: string) => window.open(path, "_blank", "noopener");
