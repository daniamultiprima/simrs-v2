/**
 * Hook data KIA maternal (backend /api/v1/kia-maternal, migrasi 805): episode kehamilan, ANC (10T),
 * nifas KF1–KF4, ringkasan cakupan & kohort ibu.
 */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Peringatan, UsiaKehamilan } from "./rules";

export type Opsi = { value: string; label: string };
export type KsprItem = { key: string; no: string; kelompok: "I" | "II" | "III"; label: string; skor: number };
export type MaternalDefinisi = {
  kspr: { item: KsprItem[]; kelompok: Record<string, string>; kategori: Record<string, string>; skor_awal: number };
  presentasi: Opsi[];
  protein_urin: Opsi[];
  reaktif: Opsi[];
  golongan_darah: string[];
  skrining_jiwa: Opsi[];
  konseling: Opsi[];
  hasil_riwayat: Opsi[];
  status_td: string[];
  lokia: Opsi[];
  laktasi: Opsi[];
  tanda_bahaya_nifas: Opsi[];
  kb_metode: Opsi[];
  jendela_kf: { ke: number; dari: number; sampai: number; label: string }[];
  lab_anc: Opsi[];
  batas: { ttd: number; lila_kek: number; hb_anemia: number };
};

export type RiwayatObstetri = { tahun?: number | null; hasil?: string | null; cara?: string | null; penolong?: string | null; bb_gram?: number | null; keterangan?: string | null };
export type StatusKehamilan = "AKTIF" | "SELESAI" | "GUGUR";
export type Kehamilan = {
  id: number;
  pasien_id: number;
  gravida: number;
  partus: number;
  abortus: number;
  hidup: number | null;
  hpht: string | null;
  hpl: string;
  hpl_dasar: "HPHT" | "USG";
  tb_cm: number | null;
  bb_sebelum_hamil: number | null;
  golongan_darah: string | null;
  rhesus: "POSITIF" | "NEGATIF" | null;
  jarak_kehamilan_bulan: number | null;
  riwayat_obstetri: RiwayatObstetri[];
  riwayat_penyakit: string | null;
  kspr_item: string[];
  kspr_skor: number;
  kspr_kategori: "KRR" | "KRT" | "KRST";
  status: StatusKehamilan;
  tanggal_selesai: string | null;
  waktu_persalinan: string | null;
  kunjungan_persalinan_id: number | null;
  catatan: string | null;
};
export type KunjunganAnc = {
  id: number;
  kehamilan_id: number;
  kunjungan_id: number;
  no_registrasi: string;
  tanggal: string;
  usia_kehamilan_minggu: number;
  usia_kehamilan_hari: number;
  trimester: number;
  kunjungan_ke: number;
  pemeriksa_id: number | null;
  pemeriksa_nama: string | null;
  is_dokter: number;
  keluhan: string | null;
  bb_kg: number | null;
  td_sistolik: number | null;
  td_diastolik: number | null;
  lila_cm: number | null;
  tfu_cm: number | null;
  presentasi: string | null;
  djj: number | null;
  edema: number;
  status_td: string | null;
  td_diberikan: string | null;
  ttd_diberikan_jumlah: number;
  ttd_kumulatif: number | null;
  hb: number | null;
  protein_urin: string | null;
  gula_darah: number | null;
  hiv: string | null;
  sifilis: string | null;
  hbsag: string | null;
  golongan_darah: string | null;
  usg: number;
  usg_hasil: string | null;
  skrining_jiwa_instrumen: string | null;
  skrining_jiwa_skor: number | null;
  skrining_jiwa_hasil: string | null;
  skrining_jiwa_catatan: string | null;
  tatalaksana: string | null;
  konseling: string[];
  rujukan: number;
  rujukan_ke: string | null;
  catatan: string | null;
  peringatan: Peringatan[];
};
export type KunjunganNifas = {
  id: number;
  kunjungan_id: number;
  no_registrasi: string;
  kehamilan_id: number | null;
  ke: number;
  waktu: string;
  waktu_persalinan: string;
  hari_pascasalin: number;
  pemeriksa_id: number | null;
  pemeriksa_nama: string | null;
  td_sistolik: number | null;
  td_diastolik: number | null;
  nadi: number | null;
  suhu: number | null;
  tfu: string | null;
  involusi: string | null;
  kontraksi: string | null;
  lokia: string | null;
  lokia_berbau: number;
  perdarahan: number;
  perdarahan_ml: number | null;
  laktasi: string | null;
  masalah_payudara: string | null;
  tanda_bahaya: string[];
  kb_konseling: number;
  kb_metode: string | null;
  vit_a: number;
  epds_skor: number | null;
  epds_menyakiti_diri: number;
  tatalaksana: string | null;
  rujukan: number;
  catatan: string | null;
  peringatan: Peringatan[];
};
export type JadwalKf = { ke: number; label: string; mulai: string; akhir: string; status: "SELESAI" | "BERJALAN" | "AKAN_DATANG" | "TERLEWAT"; kunjungan: { id: number; waktu: string }[] };
export type Ringkasan = {
  hpl: string;
  hpht_efektif: string;
  uk_kini: UsiaKehamilan | null;
  trimester_kini: number | null;
  sisa_hari_hpl: number | null;
  kspr: { skor: number; kategori: string; label: string };
  cakupan: {
    total: number;
    per_trimester: Record<"1" | "2" | "3", number>;
    target: Record<"1" | "2" | "3", number>;
    kurang_per_trimester: Record<"1" | "2" | "3", number>;
    kunjungan: { ke: number; id: number; tanggal: string; trimester: number; is_dokter: boolean; usg: boolean }[];
    dokter: { total: number; tm1: number; tm3: number };
    usg: { tm1: number; tm3: number };
    k1_murni: boolean;
    memenuhi_k6: boolean;
    memenuhi_dokter: boolean;
    memenuhi_usg: boolean;
  };
  kode_kunjungan: { ke: number; id: number; tanggal: string; trimester: number; kode: string }[];
  sepuluh_t: { kode: string; label: string; lengkap: boolean; keterangan: string }[];
  t10_kurang: string[];
  ttd_kumulatif: number;
  ttd_target: number;
  status_td: string | null;
  kunjungan_berikutnya: { tanggal: string; uk_minggu: number | null; trimester: number | null; alasan: string; terlambat: boolean } | null;
  saran_kspr: string[];
  peringatan_terakhir: Peringatan[];
  nifas: { waktu_persalinan: string; jadwal: JadwalKf[]; berikutnya: JadwalKf | null; jumlah: number } | null;
};
export type DetailKehamilan = { kehamilan: Kehamilan; anc: KunjunganAnc[]; nifas: KunjunganNifas[]; ringkasan: Ringkasan };
export type MaternalKunjungan = {
  kunjungan: { id: number; jenis: string; status: string; tanggal_daftar: string; pasien_id: number; jenis_kelamin: "L" | "P"; tanggal_lahir: string | null; umur_tahun: number | null };
  boleh: boolean;
  kehamilan: DetailKehamilan | null;
  riwayat: { id: number; gravida: number; partus: number; abortus: number; hpht: string | null; hpl: string; status: StatusKehamilan; tanggal_selesai: string | null; kspr_kategori: string }[];
  anc_kunjungan: KunjunganAnc[];
  nifas_kunjungan: KunjunganNifas[];
  saran_persalinan: { kunjungan_id: number; waktu_persalinan: string; usia_gestasi_minggu: number | null } | null;
};
export type DetailCetak = DetailKehamilan & {
  pasien: { id: number; no_rm: string; nama: string; nik: string | null; tanggal_lahir: string | null; alamat: string | null; no_hp: string | null; nama_suami?: string | null };
};

/** Pasien ringkas yang diterima komponen (props `pasien`). */
export type PasienRingkas = { id: number; nama?: string | null; no_rm?: string | null; jenis_kelamin?: string | null; tanggal_lahir?: string | null };

const kunci = (kid: number) => ["kia-maternal", "kunjungan", kid] as const;

export function useMaternalDefinisi() {
  return useQuery({ queryKey: ["kia-maternal", "definisi"], queryFn: () => api.get<MaternalDefinisi>("/kia-maternal/definisi"), staleTime: Infinity });
}
export function useMaternalKunjungan(kid: number) {
  return useQuery({ queryKey: kunci(kid), queryFn: () => api.get<MaternalKunjungan>(`/kia-maternal/kunjungan/${kid}`), enabled: kid > 0 });
}
export function useDetailKehamilan(id: number) {
  return useQuery({ queryKey: ["kia-maternal", "kehamilan", id], queryFn: () => api.get<DetailCetak>(`/kia-maternal/kehamilan/${id}`), enabled: id > 0 });
}
/** Mutasi apa pun → muat ulang data maternal kunjungan & detail kehamilan. */
export function useMaternalMutation<V = void, R = unknown>(kid: number, fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: kunci(kid) });
      void qc.invalidateQueries({ queryKey: ["kia-maternal", "kehamilan"] });
    },
  });
}

/** Nilai isian angka (AngkaInput): number, "" kosong, NaN tidak valid. */
export type NilaiAngka = number | "";
export const keAngka = (v: number | null | undefined): NilaiAngka => (v === null || v === undefined ? "" : Number(v));
export const kirimAngka = (v: NilaiAngka) => (v === "" || Number.isNaN(v) ? null : v);
export const labelDari = (opsi: Opsi[] | undefined, v: string | null | undefined) => opsi?.find((o) => o.value === v)?.label ?? v ?? "-";
