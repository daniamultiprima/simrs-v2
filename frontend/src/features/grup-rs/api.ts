/**
 * Hook data GRUP RS / multi-RS federasi (backend modules/grup-rs, N3-04).
 * Rahasia (kunci M2M) tidak pernah dikirim server — kecuali PAKET AKTIVASI yang sengaja
 * ditampilkan sekali kepada admin hub saat registrasi / terbit ulang.
 */
"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type PeranGrup = "NONAKTIF" | "HUB" | "ANGGOTA";
export type Konfigurasi = {
  peran: PeranGrup;
  status: "NONAKTIF" | "MENUNGGU" | "AKTIF" | "DICABUT" | "DIPUTUS";
  kode_rs: string | null;
  nama_rs: string | null;
  ikut_layanan: boolean;
  hub: { kode: string; nama: string; url_api?: string } | null;
  sso_aktif: boolean;
  simpul: string | null;
  kpi_interval_menit: number;
  // hanya untuk grup_rs.kelola
  izinkan_privat?: boolean;
  url_api_hub?: string | null;
  kunci_hub_id?: string | null;
  kunci_anggota_id?: string | null;
  rahasia_tersimpan?: boolean;
  bagikan_keuangan?: boolean;
  sso_percaya_2fa_hub?: boolean;
  aktivasi_at?: string | null;
  galat_terakhir?: string | null;
};

export type Anggota = {
  id: number;
  kode: string;
  nama: string;
  url_api: string;
  url_web: string | null;
  status: "MENUNGGU_AKTIVASI" | "AKTIF" | "DICABUT";
  izin_keuangan: boolean;
  kunci_hub_id: string | null;
  kunci_anggota_id: string | null;
  kunci_dibuat_at: string | null;
  aktivasi_at: string | null;
  terakhir_kontak_at: string | null;
  versi_aplikasi: string | null;
  kpi_terakhir_tarik_at: string | null;
  kpi_terakhir_sukses_at: string | null;
  kpi_galat: string | null;
  dicabut_at: string | null;
  alasan_cabut: string | null;
  catatan: string | null;
  rotasi_berjalan: boolean;
  distribusi_tertunda: number;
};
export type AnggotaDenganPaket = { anggota: Anggota; paket_aktivasi: string };

export type Kpi = {
  periode: string;
  dari: string;
  sampai: string;
  kunjungan: { rj: number; igd: number; ri: number; total: number; pasien_baru: number };
  rawat_inap: { bor: number | null; alos: number | null; toi: number | null; bto: number | null; ndr: number | null; gdr: number | null; pasien_keluar: number; hari_perawatan: number; tt_rerata: number };
  keuangan: { pendapatan: number; penerimaan: number } | null;
  klaim: { total: number; belum_diajukan: number; diajukan: number; pending: number; dispute: number; tidak_layak: number; layak: number; dibayar: number; persen_pending: number | null; nilai: { tarif_klaim: number | null; pending: number | null; dibayar: number | null } | null };
  mutu: { indikator: number; terisi: number; memenuhi_target: number; persen_memenuhi: number | null; rincian: { kode: string; nama: string; satuan: string; arah: "NAIK" | "TURUN"; target: number; nilai: number | null; memenuhi: boolean | null }[] };
  satusehat: { total_kunjungan: number; modul: { modul: string; wajib: number; terpenuhi: number; persen: number | null }[] } | null;
  data_mart_dihitung_at: string | null;
  dihitung_at: string | null;
};
export type DashboardRs = {
  kode: string;
  nama: string;
  anggota_id: number | null;
  sumber: "HUB" | "ANGGOTA";
  status: string;
  ada_web: boolean;
  izin_keuangan: boolean;
  sinkron: { terakhir_tarik_at: string | null; terakhir_sukses_at: string | null; galat: string | null; gagal_beruntun: number; terakhir_kontak_at: string | null } | null;
  data: Kpi | null;
  ditarik_at: string | null;
  umur_menit: number | null;
  basi: boolean;
};
export type TotalGrup = {
  jumlah_rs: number;
  kunjungan: Kpi["kunjungan"];
  rawat_inap: { bor: number | null; alos: number | null; toi: number | null; bto: number | null; ndr?: number | null; gdr?: number | null; pasien_keluar: number; hari_perawatan: number; tt_rerata: number | null };
  keuangan: { pendapatan: number; penerimaan: number; jumlah_rs: number } | null;
  klaim: { total: number; diajukan: number; pending: number; dispute: number; persen_pending: number | null };
  mutu: { terisi: number; memenuhi_target: number; persen_memenuhi: number | null };
  satusehat: { modul: { modul: string; wajib: number; terpenuhi: number; persen: number | null }[] } | null;
};
export type Dashboard = { periode: string; interval_menit: number; batas_basi_menit: number; rs: DashboardRs[]; total: TotalGrup };
export type Drilldown = {
  rs: { kode: string; nama: string; status: string; sumber: "HUB" | "ANGGOTA"; aktivasi_at?: string | null; terakhir_kontak_at?: string | null; versi_aplikasi?: string | null; kpi_galat?: string | null };
  riwayat: { periode: string; data: Kpi; dihitung_at: string | null; ditarik_at: string; umur_menit: number }[];
};

export type JenisMaster = "OBAT" | "LAYANAN" | "ICD10" | "ICD9CM" | "FORM_TEMPLATE";
export const LABEL_JENIS: Record<JenisMaster, string> = {
  OBAT: "Obat & atribut keselamatan",
  LAYANAN: "Layanan & tarif acuan",
  ICD10: "ICD-10 (nama tampilan)",
  ICD9CM: "ICD-9-CM (nama tampilan)",
  FORM_TEMPLATE: "Templat formulir",
};
export type PaketRingkas = {
  id: number;
  uid: string;
  jenis: JenisMaster;
  versi: number | null;
  judul: string;
  jumlah_item: number;
  status: "DRAFT" | "TERBIT";
  terbit_at: string | null;
  created_at: string;
  dibuat_oleh_nama: string | null;
  distribusi_total: number;
  distribusi_terkirim: number;
  distribusi_gagal: number;
  distribusi_dilaporkan: number;
};
export type Distribusi = {
  id: number;
  anggota_id: number;
  kode: string;
  nama: string;
  status: "MENUNGGU" | "TERKIRIM" | "GAGAL";
  percobaan: number;
  berikut_at: string | null;
  galat: string | null;
  terkirim_at: string | null;
  laporan: { diterapkan: number; ditolak: number; menunggu: number; status: string } | null;
  laporan_at: string | null;
};
export type ItemMaster = Record<string, unknown> & { kode: string; nama?: string };
export type PaketDetail = PaketRingkas & { catatan: string | null; opsi: { sertakan_tarif?: boolean; sertakan_formularium?: boolean } | null; items: ItemMaster[]; distribusi: Distribusi[] };
export type Beda = { field: string; lokal: unknown; grup: unknown };
export type MasukRingkas = {
  id: number;
  uid: string;
  hub_kode: string;
  jenis: JenisMaster;
  versi: number;
  judul: string;
  jumlah_item: number;
  status: "BARU" | "SEBAGIAN" | "SELESAI";
  diterima_at: string;
  selesai_at: string | null;
  laporan_terkirim: number;
  menunggu: number;
  diterapkan: number;
  ditolak: number;
};
export type MasukItem = {
  id: number;
  kunci: string;
  nama: string | null;
  status: "MENUNGGU" | "DITERAPKAN" | "DITOLAK";
  alasan: string | null;
  diputuskan_at: string | null;
  diputuskan_oleh_nama: string | null;
  data: ItemMaster;
  aksi: "BARU" | "UBAH" | "SAMA" | "GALAT" | null;
  beda: Beda[];
  galat: string | null;
};
export type MasukDetail = Omit<MasukRingkas, "menunggu" | "diterapkan" | "ditolak"> & { catatan: string | null; izin_lokal: string; items: MasukItem[] };
export type SinkronLog = { id: number; masuk_id: number; jenis: JenisMaster; kunci: string; versi: number; aksi: "TAMBAH" | "UBAH" | "SAMA" | "TOLAK"; sebelum: Record<string, unknown> | null; sesudah: Record<string, unknown> | null; alasan: string | null; created_at: string; pengguna_nama: string | null; judul: string | null };

export type PayloadRujukan = {
  pasien: { nama: string; jenis_kelamin: "L" | "P"; tanggal_lahir: string; nik: string | null; no_bpjs: string | null };
  rujukan: {
    no_rujukan_asal: string;
    jenis: string;
    alasan: string;
    kompetensi_kelompok: string | null;
    poli_tujuan: string | null;
    diagnosa_kode: string | null;
    diagnosa_teks: string | null;
    ringkasan_klinis: string | null;
    pemeriksaan_penunjang: string | null;
    terapi: string | null;
    kondisi_saat_dirujuk: string | null;
    transportasi: string | null;
    pendamping: string | null;
    tanggal_rujukan: string;
    dokter_perujuk: string | null;
    no_rujukan_bpjs: string | null;
  };
};
export type StatusRujukanGrup = "MENUNGGU" | "DITERIMA" | "DITOLAK" | "BATAL";
export type RujukanGrup = {
  id: number;
  uid: string;
  arah: "KELUAR" | "MASUK";
  rujukan_id: number | null;
  mitra_kode: string;
  mitra_nama: string | null;
  status: StatusRujukanGrup;
  alasan: string | null;
  kirim_jenis: "RUJUKAN" | "STATUS" | null;
  kirim_status: "MENUNGGU" | "TERKIRIM" | "GAGAL" | null;
  kirim_percobaan: number;
  kirim_galat: string | null;
  terkirim_at: string | null;
  diputuskan_at: string | null;
  created_at: string;
  pasien_nama: string | null;
  diagnosa_teks: string | null;
  diagnosa_kode: string | null;
  poli_tujuan: string | null;
  no_rujukan: string | null;
};
export type RujukanGrupDetail = RujukanGrup & { payload: PayloadRujukan; pasien_id: number | null; dikirim_oleh_nama: string | null; diputuskan_oleh_nama: string | null };
export type KandidatPasien = { id: number; no_rm: string; nama: string; jenis_kelamin: string; tanggal_lahir: string; cocok_nik: number; cocok_bpjs: number };
export type Direktori = { kode: string; nama: string };

export type Pemetaan = {
  id: number;
  peran_hub: string;
  username_hub: string | null;
  peran_id: number;
  peran_kode: string;
  peran_nama: string;
  wajib_2fa: number;
  aktif: number;
  catatan: string | null;
  jumlah_akun: number;
};
export type AkunSso = { pengguna_id: number; hub_kode: string; hub_pengguna_id: number; username_hub: string; terakhir_masuk_at: string | null; created_at: string; username: string; nama: string; aktif: number; peran_kode: string; peran_nama: string };
export type LogM2M = { id: number; arah: "MASUK" | "KELUAR"; mitra_kode: string | null; kunci_id: string | null; method: string; path: string; status_http: number | null; kode_galat: string | null; pesan: string | null; durasi_ms: number | null; ip: string | null; request_id: string | null; created_at: string };
export type TujuanSso = { id: number; kode: string; nama: string; url_web: string };

const KEY = ["grup-rs"] as const;

export const useKonfigurasi = () => useQuery({ queryKey: [...KEY, "konfigurasi"], queryFn: () => api.get<Konfigurasi>("/grup-rs/konfigurasi") });
export const useAnggota = (aktif = true) => useQuery({ queryKey: [...KEY, "anggota"], queryFn: () => api.get<Anggota[]>("/grup-rs/anggota"), enabled: aktif });
export const useDashboard = (periode: string, aktif = true) =>
  useQuery({ queryKey: [...KEY, "dashboard", periode], queryFn: () => api.get<Dashboard>("/grup-rs/dashboard", { periode }), enabled: aktif, placeholderData: keepPreviousData });
export const useDrilldown = (kode: string | null) =>
  useQuery({ queryKey: [...KEY, "drilldown", kode], queryFn: () => api.get<Drilldown>(`/grup-rs/dashboard/rs/${encodeURIComponent(kode ?? "")}`, { bulan: 12 }), enabled: Boolean(kode) });
export const usePaketList = (p: { status: string; jenis: string; page: number }, aktif = true) =>
  useQuery({ queryKey: [...KEY, "paket", p], queryFn: () => api.list<PaketRingkas>("/grup-rs/master/paket", { ...p, limit: 20 }), enabled: aktif, placeholderData: keepPreviousData });
export const usePaket = (id: number | null) => useQuery({ queryKey: [...KEY, "paket-detail", id], queryFn: () => api.get<PaketDetail>(`/grup-rs/master/paket/${id}`), enabled: Boolean(id) });
export const useSumberMaster = (jenis: JenisMaster, q: string, aktif: boolean) =>
  useQuery({ queryKey: [...KEY, "sumber", jenis, q], queryFn: () => api.get<{ kunci: string; label: string }[]>("/grup-rs/master/sumber", { jenis, q }), enabled: aktif, placeholderData: keepPreviousData });
export const useMasukList = (p: { status: string; jenis: string; page: number }, aktif = true) =>
  useQuery({ queryKey: [...KEY, "masuk", p], queryFn: () => api.list<MasukRingkas>("/grup-rs/master/masuk", { ...p, limit: 20 }), enabled: aktif, placeholderData: keepPreviousData });
export const useMasuk = (id: number | null) => useQuery({ queryKey: [...KEY, "masuk-detail", id], queryFn: () => api.get<MasukDetail>(`/grup-rs/master/masuk/${id}`), enabled: Boolean(id) });
export const useSinkronLog = (page: number, aktif = true) =>
  useQuery({ queryKey: [...KEY, "sinkron", page], queryFn: () => api.list<SinkronLog>("/grup-rs/master/sinkron-log", { page, limit: 25 }), enabled: aktif, placeholderData: keepPreviousData });
export const useRujukanGrup = (p: { arah: string; status: string; page: number }, aktif = true) =>
  useQuery({ queryKey: [...KEY, "rujukan", p], queryFn: () => api.list<RujukanGrup>("/grup-rs/rujukan", { ...p, limit: 20 }), enabled: aktif, placeholderData: keepPreviousData });
export const useRujukanGrupDetail = (id: number | null) => useQuery({ queryKey: [...KEY, "rujukan-detail", id], queryFn: () => api.get<RujukanGrupDetail>(`/grup-rs/rujukan/${id}`), enabled: Boolean(id) });
export const useKandidatPasien = (id: number | null, aktif: boolean) =>
  useQuery({ queryKey: [...KEY, "kandidat", id], queryFn: () => api.get<KandidatPasien[]>(`/grup-rs/rujukan/${id}/kandidat-pasien`), enabled: Boolean(id) && aktif });
export const useDirektori = (aktif: boolean) => useQuery({ queryKey: [...KEY, "direktori"], queryFn: () => api.get<Direktori[]>("/grup-rs/rujukan/direktori"), enabled: aktif, staleTime: 60_000 });
export const usePemetaan = (aktif: boolean) => useQuery({ queryKey: [...KEY, "pemetaan"], queryFn: () => api.get<Pemetaan[]>("/grup-rs/sso/pemetaan"), enabled: aktif });
export const useAkunSso = (aktif: boolean) => useQuery({ queryKey: [...KEY, "akun-sso"], queryFn: () => api.get<AkunSso[]>("/grup-rs/sso/akun"), enabled: aktif });
export const useTujuanSso = (aktif: boolean) => useQuery({ queryKey: [...KEY, "sso-tujuan"], queryFn: () => api.get<TujuanSso[]>("/grup-rs/sso/tujuan"), enabled: aktif });
export const useLogM2M = (p: { arah: string; page: number }, aktif: boolean) =>
  useQuery({ queryKey: [...KEY, "log", p], queryFn: () => api.list<LogM2M>("/grup-rs/log-m2m", { ...p, limit: 25 }), enabled: aktif, placeholderData: keepPreviousData });

/** Mutasi apa pun di grup RS → segarkan semua data grup. */
export function useGrupMutation<TVar, TRes>(fn: (v: TVar) => Promise<TRes>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: KEY }) });
}

/** Periode bulan berjalan (YYYY-MM, waktu lokal). */
export function periodeIni() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** Tampilkan nilai mentah perbandingan master (pratinjau perbedaan). */
export function tampilNilai(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}
