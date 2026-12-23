/**
 * Hook data modul ICU / HCU flowsheet (backend: /api/v1/icu, migrasi 640).
 */
"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type JenisSkor = "SOFA" | "APACHE_II" | "QSOFA";

export type PasienIcu = {
  id: number;
  no_registrasi: string;
  jenis: "RJ" | "IGD" | "RI";
  waktu_daftar: string;
  unit_id: number;
  unit_nama: string;
  unit_jenis: string;
  pasien_id: number;
  no_rm: string;
  pasien_nama: string;
  jenis_kelamin: "L" | "P";
  tanggal_lahir: string;
  alergi: string | null;
  bed_kode: string | null;
  kamar_nama: string | null;
  dpjp_nama: string | null;
  observasi_terakhir: string | null;
  dukungan_napas: string | null;
  news2: number | null;
  infus_aktif: number;
  vasoaktif_aktif: number;
  sofa: number | null;
  apache2: number | null;
  balans_hari_ini: number;
  urin_hari_ini: number;
};

export type Observasi = {
  id: number;
  kunjungan_id: number;
  tanda_vital_id: number;
  waktu: string;
  sistolik: number | null;
  diastolik: number | null;
  nadi: number | null;
  respirasi: number | null;
  suhu: string | number | null;
  spo2: number | null;
  kesadaran: string | null;
  gcs_e: number | null;
  gcs_v: number | null;
  gcs_m: number | null;
  gcs_total: number | null;
  skala_nyeri: number | null;
  gula_darah: string | null;
  skor_ews: number | null;
  map: number | null;
  map_sumber: "INVASIF" | "NIBP";
  map_invasif: number | null;
  cvp: string | number | null;
  irama: string | null;
  rass: number | null;
  cpot: number | null;
  pupil_kiri: string | number | null;
  pupil_kanan: string | number | null;
  refleks_kiri: string | null;
  refleks_kanan: string | null;
  dukungan_napas: string | null;
  o2_lpm: string | number | null;
  fio2: number | null;
  vent_mode: string | null;
  peep: string | number | null;
  tidal_volume: number | null;
  rr_set: number | null;
  pressure_support: string | number | null;
  pip: string | number | null;
  plateau: string | number | null;
  etco2: number | null;
  catatan: string | null;
  created_by: number;
  created_at: string;
  petugas_nama: string | null;
};

export type Titrasi = { id: number; waktu: string; dosis: string | number | null; laju_ml_jam: string | number; alasan: string | null; petugas_nama: string | null };
export type Infus = {
  id: number;
  obat: string;
  kategori: string;
  vasoaktif: string | null;
  sediaan: string | null;
  konsentrasi: string | number | null;
  konsentrasi_satuan: "MG_ML" | "MCG_ML" | "UNIT_ML" | null;
  satuan_dosis: string;
  berat_badan: string | number | null;
  mulai_at: string;
  selesai_at: string | null;
  status: "BERJALAN" | "BERHENTI";
  alasan_stop: string | null;
  catatan: string | null;
  dibuat_nama?: string | null;
  titrasi: Titrasi[];
  volume_per_jam?: number[];
  dosis_per_jam?: ({ dosis: number | null; laju: number } | null)[];
  volume_total?: number;
};

export type Cairan = { id: number; waktu: string; arah: "MASUK" | "KELUAR"; jenis: string; volume_ml: string | number; keterangan: string | null; created_by: number; created_at: string; petugas_nama: string | null };

export type PerJam = { masuk: Record<string, number>; keluar: Record<string, number>; total_masuk: number; total_keluar: number; balans: number; balans_kumulatif: number; urin_ml_kg_jam: number | null };

export type Flowsheet = {
  pasien: {
    id: number;
    no_registrasi: string;
    jenis: string;
    status: string;
    waktu_daftar: string;
    no_rm: string;
    pasien_nama: string;
    jenis_kelamin: "L" | "P";
    tanggal_lahir: string;
    alergi: string | null;
    unit_nama: string;
    unit_jenis: string;
    bed_kode: string | null;
    kamar_nama: string | null;
    dpjp_nama: string | null;
    diagnosa_utama: string | null;
    berat_badan: number | null;
  } | null;
  periode: { tanggal: string; jam_mulai: number; dari: string; sampai: string; jam: string[] };
  observasi: Observasi[];
  cairan: Cairan[];
  infus: Infus[];
  per_jam: PerJam[];
  total: {
    masuk: Record<string, number>;
    keluar: Record<string, number>;
    total_masuk: number;
    total_keluar: number;
    balans: number;
    urin_ml: number;
    urin_ml_kg_jam: number | null;
    iwl_estimasi: number | null;
    balans_dengan_iwl: number | null;
    iwl_ml_kg_hari: number;
  };
  balans_kumulatif_rawat: { masuk: number; keluar: number; balans: number };
  skor_terakhir: Partial<Record<JenisSkor, { id: number; skor: number; waktu: string; prediksi_mortalitas: number | string | null }>>;
};

export type Referensi = {
  jenis_cairan: { MASUK: string[]; KELUAR: string[] };
  irama: string[];
  vent_mode: string[];
  dukungan_napas: string[];
  kategori_diagnosis: { kode: string; label: string; bobot: number }[];
};

export type HasilSkor = {
  skor: number;
  rincian: Record<string, { skor: number; nilai: number | string }>;
  hilang: string[];
  lengkap: boolean;
  aps?: number;
  poin_umur?: number;
  poin_kronis?: number;
  prediksi_mortalitas?: number | null;
  positif?: boolean;
};
export type SkorTersimpan = {
  id: number;
  jenis: JenisSkor;
  waktu: string;
  skor: number;
  prediksi_mortalitas: number | string | null;
  input: Record<string, number | boolean | string>;
  /** Rincian per komponen + `_hilang` (komponen tanpa data) + `_aps`/`_umur`/`_kronis` (APACHE II). */
  rincian: Record<string, { skor: number; nilai: number | string } | string[] | number>;
  lengkap: number;
  catatan: string | null;
  petugas_nama: string | null;
  created_by: number;
  created_at: string;
};
export type Prefill = { dari: string; sampai: string; input: Record<string, number | boolean | string>; sumber: Record<string, string>; hasil: HasilSkor };

export type Tren = {
  dari: string;
  sampai: string;
  titik: { waktu: string; sistolik: number | null; diastolik: number | null; nadi: number | null; respirasi: number | null; suhu: number | null; spo2: number | null; map: number | null; cvp: number | null; news2: number | null; gcs: number | null; fio2: number | null; peep: number | null }[];
  harian: { tanggal: string; masuk: number; keluar: number; balans: number; urin_ml_kg_jam: number | null }[];
  skor: { id: number; jenis: JenisSkor; waktu: string; skor: number; prediksi_mortalitas: number | string | null }[];
};

export const icuKeys = { all: ["icu"] as const, kunjungan: (kid: number) => ["icu", "k", kid] as const };

export function useReferensiIcu() {
  return useQuery({ queryKey: ["icu", "referensi"], queryFn: () => api.get<Referensi>("/icu/referensi"), staleTime: Infinity, gcTime: 60 * 60_000 });
}
export function usePasienIcu(unitId?: string) {
  return useQuery({ queryKey: ["icu", "pasien", unitId ?? ""], queryFn: ({ signal }) => api.get<PasienIcu[]>("/icu/pasien", { unit_id: unitId || undefined }, signal), refetchInterval: 60_000 });
}
export function useFlowsheet(kid: number, tanggal: string | undefined, jamMulai = 7, iwl = 15) {
  return useQuery({
    queryKey: [...icuKeys.kunjungan(kid), "flowsheet", tanggal ?? "", jamMulai, iwl],
    queryFn: ({ signal }) => api.get<Flowsheet>(`/icu/kunjungan/${kid}/flowsheet`, { tanggal: tanggal || undefined, jam_mulai: jamMulai, iwl }, signal),
    // Flowsheet dipakai bersama beberapa perawat → segarkan berkala (infus kontinu terus menambah volume).
    refetchInterval: 60_000,
  });
}
export function useTren(kid: number, hari: number, enabled = true) {
  return useQuery({ queryKey: [...icuKeys.kunjungan(kid), "tren", hari], queryFn: ({ signal }) => api.get<Tren>(`/icu/kunjungan/${kid}/tren`, { hari }, signal), enabled });
}
export function useSkorRiwayat(kid: number, jenis?: JenisSkor) {
  return useQuery({ queryKey: [...icuKeys.kunjungan(kid), "skor", jenis ?? ""], queryFn: ({ signal }) => api.get<SkorTersimpan[]>(`/icu/kunjungan/${kid}/skor`, { jenis }, signal) });
}
/** Nilai terburuk 24 jam dari data terekam (TTV, lab, infus, cairan) — dipanggil saat tombol "Isi dari data" ditekan. */
export function prefillSkor(kid: number, jenis: JenisSkor, waktu?: string) {
  return api.get<Prefill>(`/icu/kunjungan/${kid}/skor/prefill`, { jenis, waktu: waktu || undefined });
}
/** Kalkulator skor tanpa simpan (POST /icu/skor/hitung, idempoten) — dipanggil ulang saat isian berubah. */
export function useHitungSkor(jenis: JenisSkor, input: Record<string, unknown>, enabled = true) {
  return useQuery({
    queryKey: ["icu", "hitung-skor", jenis, input],
    queryFn: () => api.post<HasilSkor>("/icu/skor/hitung", { jenis, input }),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: Infinity,
    retry: false,
  });
}

/** Mutation generik: setelah sukses, data ICU kunjungan & TTV RME dimuat ulang. */
export function useIcuMutation<TVars, TRes = unknown>(kid: number, fn: (v: TVars) => Promise<TRes>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: icuKeys.kunjungan(kid) });
      qc.invalidateQueries({ queryKey: ["icu", "pasien"] });
      qc.invalidateQueries({ queryKey: ["rme", kid] });
    },
  });
}

export const LABEL_CAIRAN: Record<string, string> = {
  ORAL: "Oral", ENTERAL: "Enteral (NGT/OGT)", PARENTERAL: "Parenteral (kolf/bolus)", TRANSFUSI: "Transfusi", OBAT: "Obat IV/pengencer", LAIN: "Lain-lain",
  URIN: "Urin", DRAIN: "Drain", NGT: "Cairan NGT", MUNTAH: "Muntah", FESES: "Feses", PERDARAHAN: "Perdarahan", ULTRAFILTRASI: "Ultrafiltrasi (CRRT/HD)",
  INFUS_KONTINU: "Infus kontinu (syringe/infusion pump)",
};
export const LABEL_DUKUNGAN: Record<string, string> = { SPONTAN: "Spontan (udara ruang)", NASAL: "Kanul nasal", MASKER: "Masker sederhana", NRM: "NRM", HFNC: "HFNC", NIV: "NIV (CPAP/BiPAP)", VENTILATOR: "Ventilator mekanik" };
export const LABEL_SATUAN_DOSIS: Record<string, string> = { MCG_KG_MENIT: "µg/kg/menit", MCG_MENIT: "µg/menit", MG_JAM: "mg/jam", MG_KG_JAM: "mg/kg/jam", UNIT_JAM: "unit/jam", ML_JAM: "mL/jam" };
export const LABEL_KONSENTRASI: Record<string, string> = { MG_ML: "mg/mL", MCG_ML: "µg/mL", UNIT_ML: "unit/mL" };
export const RASS: { v: number; label: string }[] = [
  { v: 4, label: "+4 Agresif" }, { v: 3, label: "+3 Sangat agitasi" }, { v: 2, label: "+2 Agitasi" }, { v: 1, label: "+1 Gelisah" }, { v: 0, label: "0 Sadar & tenang" },
  { v: -1, label: "−1 Mengantuk" }, { v: -2, label: "−2 Sedasi ringan" }, { v: -3, label: "−3 Sedasi sedang" }, { v: -4, label: "−4 Sedasi dalam" }, { v: -5, label: "−5 Tidak dapat dibangunkan" },
];

/** Angka dari string/number DB (DECIMAL → string). */
export const num = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number(v));
export const fmt = (v: unknown, digits = 0) => {
  const n = num(v);
  return n === null || Number.isNaN(n) ? "" : n.toLocaleString("id-ID", { maximumFractionDigits: digits });
};

/**
 * Rekam medis = dokumen hukum: catatan hanya dapat diubah/dihapus PENULISNYA dalam 24 jam
 * (sama dengan assertAuthorWindow di backend). Dipakai untuk menampilkan tombol saja.
 */
export function bolehUbahCatatan(row: { created_by: number; created_at: string }, userId: number | undefined) {
  if (!userId || Number(row.created_by) !== Number(userId)) return false;
  const t = new Date(String(row.created_at).replace(" ", "T")).getTime();
  return Number.isFinite(t) && Date.now() - t <= 24 * 3_600_000;
}

export const LABEL_JENIS_SKOR: Record<JenisSkor, string> = { SOFA: "SOFA", APACHE_II: "APACHE II", QSOFA: "qSOFA" };
