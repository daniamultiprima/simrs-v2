/**
 * Hook & tipe data BAYI BARU LAHIR (backend /api/v1/kia-neonatal — modules/kia-neonatal, migrasi 806).
 *   GET  /kia-neonatal/definisi · GET /kia-neonatal/bayi/:pid
 *   PUT  /kia-neonatal/bayi/:pid/esensial
 *   POST /kia-neonatal/bayi/:pid/skrining · PUT|DELETE /kia-neonatal/skrining/:sid
 *   POST /kia-neonatal/bayi/:pid/kn · PUT|DELETE /kia-neonatal/kn/:knid
 *   POST /kia-neonatal/bayi/:pid/ballard · DELETE /kia-neonatal/ballard/:bid
 *   GET  /kia-neonatal/worklist · GET /kia-neonatal/ekspor (CSV)
 * Izin backend: baca rme.lihat; tulis rme.tulis + kunjungan_id (bayi atau ibunya) yang masih aktif.
 */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

export type Opsi = { value: string; label: string };
export type YaTidak = "YA" | "TIDAK";
export type JenisSkrining = "SHK" | "G6PD" | "CAH" | "PJB" | "IKTERUS" | "OAE" | "ROP" | "LAINNYA";
export type StatusSkrining = "DIJADWALKAN" | "SAMPEL_DIAMBIL" | "DIKIRIM" | "HASIL_ADA" | "DITUNDA" | "TIDAK_DILAKUKAN";
export type HasilSkrining = "NORMAL" | "TIDAK_NORMAL" | "PERLU_ULANG";
export type StatusItem =
  | "SELESAI"
  | "MENUNGGU_HASIL"
  | "JATUH_TEMPO"
  | "TERLAMBAT"
  | "BELUM_WAKTUNYA"
  | "DITUNDA"
  | "PERLU_ULANG"
  | "TINDAK_LANJUT"
  | "TIDAK_DILAKUKAN"
  | "TIDAK_PERLU";

export type DefinisiBbl = {
  jenis_skrining: { value: JenisSkrining; label: string; dbs: boolean; satuan: string | null }[];
  status_skrining: Opsi[];
  hasil_skrining: Opsi[];
  status_item: Opsi[];
  tanda_bahaya: Opsi[];
  tali_pusat: Opsi[];
  topik_kie: Opsi[];
  tindakan_kn: Opsi[];
  jendela_kn: { ke: number; label: string; dariJam: number; sampaiJam: number }[];
  kramer: { zona: number; area: string; perkiraan: number; rentang: string }[];
};

export type Esensial = {
  pasien_id: number;
  kunjungan_id: number | null;
  berat_lahir_gram: number | null;
  usia_gestasi_minggu: number | null;
  imd_status: YaTidak | null;
  imd_mulai: string | null;
  imd_durasi_menit: number | null;
  imd_alasan_tidak: string | null;
  vitk_status: YaTidak | null;
  vitk_waktu: string | null;
  vitk_dosis_mg: string | number | null;
  vitk_rute: "IM" | "ORAL" | null;
  vitk_petugas_id: number | null;
  vitk_petugas_nama: string | null;
  vitk_alasan_tidak: string | null;
  mata_status: YaTidak | null;
  mata_waktu: string | null;
  mata_obat: string | null;
  mata_petugas_id: number | null;
  mata_petugas_nama: string | null;
  mata_alasan_tidak: string | null;
  hb0_status: YaTidak | null;
  hb0_imunisasi_id: number | null;
  hb0_waktu: string | null;
  hb0_alasan_tidak: string | null;
  catatan: string | null;
  updated_at: string;
};

export type Skrining = {
  id: number;
  pasien_id: number;
  kunjungan_id: number | null;
  jenis: JenisSkrining;
  jenis_lain: string | null;
  percobaan_ke: number;
  status: StatusSkrining;
  waktu_jadwal: string | null;
  waktu_pengambilan: string | null;
  umur_jam: number | null;
  alasan_tunda: string | null;
  lab_tujuan: string | null;
  no_spesimen: string | null;
  waktu_kirim: string | null;
  waktu_hasil: string | null;
  hasil: HasilSkrining | null;
  nilai: string | number | null;
  satuan: string | null;
  spo2_tangan: string | number | null;
  spo2_kaki: string | number | null;
  spo2_selisih: string | number | null;
  kramer_zona: number | null;
  bilirubin_mg_dl: string | number | null;
  bilirubin_metode: "TSB" | "TCB" | null;
  tindak_lanjut: string | null;
  petugas_id: number | null;
  petugas_nama: string | null;
  catatan: string | null;
};

export type KunjunganNeonatal = {
  id: number;
  kunjungan_id: number;
  no_registrasi: string | null;
  pasien_id: number;
  kn_ke: 1 | 2 | 3;
  waktu: string;
  umur_jam: number;
  umur_hari: number;
  bb_gram: number | null;
  pb_cm: string | number | null;
  lk_cm: string | number | null;
  suhu_c: string | number | null;
  nadi: number | null;
  napas: number | null;
  tanda_bahaya: string[];
  asi_eksklusif: YaTidak | null;
  tali_pusat: string | null;
  ikterus_zona: number | null;
  imunisasi_catatan: string | null;
  kie: string[];
  tindakan: "TIDAK_ADA" | "TATALAKSANA" | "RUJUK" | null;
  catatan: string | null;
  petugas_id: number | null;
  petugas_nama: string | null;
};

export type Ballard = {
  id: number;
  kunjungan_id: number | null;
  waktu: string;
  umur_jam: number | null;
  nilai: Record<string, number>;
  skor_neuromuskular: number;
  skor_fisik: number;
  skor_total: number;
  usia_gestasi_minggu: string | number;
  petugas_nama: string | null;
  catatan: string | null;
};

export type ItemRingkasan = {
  kode: string;
  label: string;
  status: StatusItem;
  dasar?: string;
  batas_mulai?: string | null;
  batas_akhir?: string | null;
  catatan?: string | null;
  waktu?: string | null;
  ref_id?: number | null;
  hasil?: HasilSkrining | null;
  ke?: number;
  kunjungan_id?: number;
};

export type Ringkasan = {
  lahir: string;
  umur_jam: number | null;
  umur_hari: number | null;
  neonatal: boolean;
  berat_lahir_gram: number | null;
  usia_gestasi_minggu: number | null;
  esensial: ItemRingkasan[];
  skrining: ItemRingkasan[];
  kn: ItemRingkasan[];
  rop: { layak: boolean; alasan: string[]; dataKurang: boolean; jendela: { dariHari: number; sampaiHari: number; keterangan: string } | null };
  klaim: { bpjs: boolean; bukti_shk: boolean; bukti_shk_lengkap: boolean; skrining_id: number | null; waktu_pengambilan: string | null; no_spesimen: string | null; dasar: string; pesan: string };
  peringatan: string[];
  jumlah: { terlambat: number; jatuh_tempo: number; perlu_ulang: number; tindak_lanjut: number; ditunda: number };
};

export type DetailBayi = {
  bayi: { id: number; no_rm: string; nama: string; jenis_kelamin: "L" | "P"; tanggal_lahir: string | null; jam_lahir: string | null; ibu_pasien_id: number | null; ibu_nama: string | null; ibu_no_rm: string | null };
  lahir: { waktu_lahir: string | null; jam_diketahui: boolean; berat_lahir_gram: number | null; usia_gestasi_minggu: number | null; sumber_gestasi: "CATATAN" | "BALLARD" | null; lahir_di_rs: boolean };
  kelahiran: { id: number; waktu_lahir: string; berat_lahir_gram: number | null; usia_gestasi_minggu: number | null; imd: number } | null;
  esensial: Esensial | null;
  hb0: { id: number; waktu: string; no_batch: string; kunjungan_id: number | null; status_lapor: string } | null;
  skrining: Skrining[];
  kn: KunjunganNeonatal[];
  ballard: Ballard[];
  kunjungan_aktif: { id: number; no_registrasi: string; jenis: string; unit_nama: string | null }[];
  ringkasan: Ringkasan | null;
};

export type BarisWorklist = {
  pasien_id: number;
  no_rm: string;
  nama: string;
  jenis_kelamin: "L" | "P";
  ibu_nama: string | null;
  waktu_lahir: string;
  umur_jam: number;
  umur_hari: number;
  berat_lahir_gram: number | null;
  usia_gestasi_minggu: number | null;
  kunjungan_id: number | null;
  no_registrasi: string | null;
  kunjungan_aktif: boolean;
  unit_nama: string | null;
  bpjs_tanpa_bukti_shk: boolean;
  terlambat: number;
  item: { kode: string; label: string; status: StatusItem; batas_mulai: string | null; batas_akhir: string | null; catatan: string | null }[];
};

export const STATUS_TONE: Record<StatusItem, Tone> = {
  SELESAI: "success",
  MENUNGGU_HASIL: "info",
  JATUH_TEMPO: "warning",
  TERLAMBAT: "danger",
  BELUM_WAKTUNYA: "neutral",
  DITUNDA: "accent",
  PERLU_ULANG: "warning",
  TINDAK_LANJUT: "danger",
  TIDAK_DILAKUKAN: "neutral",
  TIDAK_PERLU: "neutral",
};
export const STATUS_LABEL: Record<StatusItem, string> = {
  SELESAI: "Selesai",
  MENUNGGU_HASIL: "Menunggu hasil",
  JATUH_TEMPO: "Jatuh tempo",
  TERLAMBAT: "Terlambat",
  BELUM_WAKTUNYA: "Belum waktunya",
  DITUNDA: "Ditunda",
  PERLU_ULANG: "Perlu ulang",
  TINDAK_LANJUT: "Perlu tindak lanjut",
  TIDAK_DILAKUKAN: "Tidak dilakukan",
  TIDAK_PERLU: "Tidak diperlukan",
};

export const kunciBayi = (pid: number) => ["kia-neonatal", "bayi", pid] as const;

export function useDefinisiBbl() {
  return useQuery({ queryKey: ["kia-neonatal", "definisi"], queryFn: () => api.get<DefinisiBbl>("/kia-neonatal/definisi"), staleTime: 60 * 60_000 });
}

export function useBayi(pid: number) {
  return useQuery({ queryKey: kunciBayi(pid), queryFn: () => api.get<DetailBayi>(`/kia-neonatal/bayi/${pid}`), enabled: pid > 0 });
}

/** Mutasi data bayi → muat ulang detail bayi & worklist. */
export function useBblMutation<V = void, R = unknown>(pid: number, fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: kunciBayi(pid) });
      qc.invalidateQueries({ queryKey: ["kia-neonatal", "worklist"] });
    },
  });
}

export function useWorklistBbl(q: { unit_id?: string; cakupan?: string; status?: string }) {
  return useQuery({
    queryKey: ["kia-neonatal", "worklist", q],
    queryFn: () => api.get<{ rows: BarisWorklist[]; dibuat: string }>("/kia-neonatal/worklist", { unit_id: q.unit_id || undefined, cakupan: q.cakupan || undefined, status: q.status || undefined }),
    refetchInterval: 5 * 60_000,
  });
}
