/**
 * Hook & tipe TUMBUH KEMBANG ANAK (backend /api/v1/tumbuh-kembang — migrasi 808).
 *   GET  /tumbuh-kembang/pasien/:pid               ringkasan: pasien, umur, saran, seri pengukuran, skrining
 *   POST /tumbuh-kembang/hitung                    pratinjau z-skor (form, tanpa menyimpan)
 *   GET  /tumbuh-kembang/kurva                     garis SD WHO untuk grafik
 *   POST|PATCH|DELETE /tumbuh-kembang/pengukuran   (server menghitung z-skor & kategori)
 *   POST|PATCH|DELETE /tumbuh-kembang/skrining     (server menilai skor & interpretasi Permenkes 66/2014)
 *   GET  /tumbuh-kembang/instrumen · /referensi · /register
 * Izin backend: baca rme.lihat / rme.tulis; tulis rme.tulis (kunjungan aktif bila tertaut kunjungan).
 */
"use client";

import { useEffect, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

export type Indikator = "bb_u" | "tb_u" | "bb_tb" | "imt_u" | "lk_u" | "lila_u";
export type CaraUkur = "TERLENTANG" | "BERDIRI";
export type JenisSkrining = "KPSP" | "TDD" | "TDL" | "KMME" | "CHAT" | "GPPH";

export type KategoriZ = { kode: string; label: string; tone: Tone; sumber: string };
export type HasilIndikator = { z: number; flag: boolean; kategori: KategoriZ | null } | null;
export type HasilHitung = {
  standar: "WHO2006" | "WHO2007" | null;
  kelompok: "BALITA" | "ANAK" | null;
  umur_hari: number | null;
  umur_bulan: number | null;
  pb_tb_koreksi_cm: number | null;
  koreksi_cm: number;
  imt: number | null;
  indikator: Record<Indikator, HasilIndikator>;
  status: { stunting: boolean; wasting: boolean; underweight: boolean; gizi_buruk: boolean; gizi_lebih: boolean };
  peringatan: string[];
};

export type Pengukuran = {
  id: number;
  pasien_id: number;
  kunjungan_id: number | null;
  tanggal: string;
  umur_hari: number;
  umur_bulan: number;
  jenis_kelamin: "L" | "P";
  standar: "WHO2006" | "WHO2007" | null;
  kelompok: "BALITA" | "ANAK" | null;
  bb_kg: number | null;
  pb_tb_cm: number | null;
  cara_ukur: CaraUkur | null;
  pb_tb_koreksi_cm: number | null;
  lk_cm: number | null;
  lila_cm: number | null;
  edema: number;
  imt: number | null;
  stunting: number;
  wasting: number;
  underweight: number;
  gizi_buruk: number;
  gizi_lebih: number;
  catatan: string | null;
  petugas_nama: string | null;
  dicatat_nama: string | null;
  no_registrasi: string | null;
  indikator: Record<Indikator, HasilIndikator>;
  peringatan: string[];
};

export type Skrining = {
  id: number;
  pasien_id: number;
  kunjungan_id: number | null;
  tanggal: string;
  jenis: JenisSkrining;
  umur_bulan: number;
  kelompok: string;
  jawaban: Record<string, unknown>;
  skor: number | null;
  hasil: string;
  hasil_label: string;
  hasil_tone: Tone;
  rincian: Record<string, unknown> | null;
  rujuk: number;
  tindak_lanjut: string | null;
  catatan: string | null;
  petugas_nama: string | null;
  dicatat_nama: string | null;
  no_registrasi: string | null;
};

export type InstrumenBerlaku = { jenis: JenisSkrining; label: string; kelompok: string | null };
export type RingkasanTk = {
  pasien: { id: number; no_rm: string; nama: string; jenis_kelamin: "L" | "P" | null; tanggal_lahir: string | null };
  tanggal: string;
  umur_hari: number | null;
  umur_bulan: number | null;
  umur_bulan_kpsp: number | null;
  anak: boolean;
  cara_ukur_disarankan: CaraUkur | null;
  skrining_berlaku: InstrumenBerlaku[];
  kpsp_tepat_jadwal: boolean;
  pengukuran: Pengukuran[];
  skrining: Skrining[];
};

export type TitikKurva = { x: number; sd: Record<string, number> };
export type Kurva = { indikator: Indikator; jk: "L" | "P"; ukur: "PB" | "TB" | null; x: "bulan" | "cm"; titik: TitikKurva[] };

export type ButirInstrumen = { id: number; jenis: JenisSkrining; kelompok: string; nomor: number; kode: string | null; teks: string; domain: string | null; sumber: string | null; sampel: number; aktif: number };

export type Referensi = {
  skrining: {
    jenis: { jenis: JenisSkrining; label: string; umur_bulan: [number, number] }[];
    jadwal_kpsp: number[];
    kelompok_tdd: { kode: string; label: string; min: number; max: number }[];
    domain: Record<string, string>;
    hasil: Record<string, { label: string; tone: Tone }>;
  };
  register: Record<string, string>;
  kategori: Record<string, { indeks: string; umur: string; sumber: string }>;
};

export const kunciTk = (pid: number) => ["tumbuh-kembang", "pasien", pid] as const;

export function useRingkasanTk(pasienId: number) {
  return useQuery({ queryKey: kunciTk(pasienId), queryFn: () => api.get<RingkasanTk>(`/tumbuh-kembang/pasien/${pasienId}`), enabled: pasienId > 0 });
}

export function useReferensiTk() {
  return useQuery({ queryKey: ["tumbuh-kembang", "referensi"], queryFn: () => api.get<Referensi>("/tumbuh-kembang/referensi"), staleTime: 60 * 60_000 });
}

export function useKurva(indikator: Indikator, jk: "L" | "P" | null | undefined, ukur: "PB" | "TB", sampaiBulan: number) {
  return useQuery({
    queryKey: ["tumbuh-kembang", "kurva", indikator, jk, indikator === "bb_tb" ? ukur : "-", indikator === "bb_tb" ? 0 : sampaiBulan],
    queryFn: () => api.get<Kurva>("/tumbuh-kembang/kurva", { indikator, jk: jk ?? "L", ukur, sampai_bulan: sampaiBulan }),
    enabled: Boolean(jk),
    staleTime: Infinity,
  });
}

export function useInstrumen(jenis: JenisSkrining | null, kelompok: string | null) {
  return useQuery({
    queryKey: ["tumbuh-kembang", "instrumen", jenis, kelompok],
    queryFn: () => api.get<ButirInstrumen[]>("/tumbuh-kembang/instrumen", { jenis: jenis ?? undefined, kelompok: kelompok ?? undefined }),
    enabled: Boolean(jenis && kelompok && jenis !== "TDL"),
    staleTime: 10 * 60_000,
  });
}

/** Mutasi apa pun → muat ulang ringkasan pasien. */
export function useTkMutation<V = void, R = unknown>(pasienId: number, fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: kunciTk(pasienId) }) });
}

export type IsiUkur = { bb_kg: number | null; pb_tb_cm: number | null; cara_ukur: CaraUkur | null; lk_cm: number | null; lila_cm: number | null; edema: boolean };

/** Pratinjau z-skor (debounce 400 ms) — sumber kebenaran tetap server (tabel LMS WHO). */
export function usePratinjauZ(pasienId: number, tanggal: string, isi: IsiUkur, aktif: boolean) {
  const kunci = JSON.stringify({ pasienId, tanggal, ...isi });
  const [tunda, setTunda] = useState(kunci);
  useEffect(() => {
    const t = setTimeout(() => setTunda(kunci), 400);
    return () => clearTimeout(t);
  }, [kunci]);
  const adaIsi = [isi.bb_kg, isi.pb_tb_cm, isi.lk_cm, isi.lila_cm].some((v) => v !== null);
  return useQuery({
    queryKey: ["tumbuh-kembang", "hitung", tunda],
    queryFn: () => api.post<HasilHitung>("/tumbuh-kembang/hitung", JSON.parse(tunda)),
    enabled: aktif && adaIsi && /^\d{4}-\d{2}-\d{2}$/.test(tanggal) && tunda === kunci,
    placeholderData: keepPreviousData,
    retry: false,
    staleTime: 60_000,
  });
}

export const LABEL_INDIKATOR: Record<Indikator, string> = {
  bb_u: "BB/U",
  tb_u: "PB-TB/U",
  bb_tb: "BB/PB-TB",
  imt_u: "IMT/U",
  lk_u: "LK/U",
  lila_u: "LiLA/U",
};

/** Satuan sumbu Y per indikator. */
export const SATUAN: Record<Indikator, string> = { bb_u: "kg", tb_u: "cm", bb_tb: "kg", imt_u: "kg/m²", lk_u: "cm", lila_u: "cm" };

/** Nilai ukur titik anak untuk indikator (PB/TB memakai nilai terkoreksi seperti WHO). */
export function nilaiTitik(p: Pick<Pengukuran, "bb_kg" | "pb_tb_cm" | "pb_tb_koreksi_cm" | "imt" | "lk_cm" | "lila_cm">, ind: Indikator): number | null {
  switch (ind) {
    case "bb_u":
      return p.bb_kg;
    case "tb_u":
      return p.pb_tb_koreksi_cm ?? p.pb_tb_cm;
    case "bb_tb":
      return p.bb_kg;
    case "imt_u":
      return p.imt;
    case "lk_u":
      return p.lk_cm;
    case "lila_u":
      return p.lila_cm;
  }
}

/** "2 th 3 bln" / "7 bln" dari umur bulan. */
export function teksUmur(bulan: number | null | undefined) {
  if (bulan === null || bulan === undefined) return "-";
  const b = Math.floor(bulan);
  if (b < 1) return "< 1 bln";
  if (b < 24) return `${b} bln`;
  return `${Math.floor(b / 12)} th${b % 12 ? ` ${b % 12} bln` : ""}`;
}

/** Angka z dengan tanda (+1,25 / −2,10). */
export const teksZ = (z: number | null | undefined) =>
  z === null || z === undefined ? "–" : `${z > 0 ? "+" : z < 0 ? "−" : ""}${Math.abs(z).toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
