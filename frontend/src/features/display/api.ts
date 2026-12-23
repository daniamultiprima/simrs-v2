/**
 * Data layar TV publik (/display/*) + pengelolaan admin (Pengaturan → Layar Informasi).
 *
 * Endpoint publik /display/publik/* hanya berisi data agregat tanpa identitas pasien.
 * Pembaruan realtime: socket room `display:<topik>` event "display:refresh"
 * → query terkait di-invalidate (lihat useDisplayRefresh di hooks.ts).
 */
"use client";

import { useQuery } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import type { ID } from "@/lib/types";
import { catatWaktuServer } from "./clock";

// ---------------------------------------------------------------------------
// Tipe
// ---------------------------------------------------------------------------
export type JenisLayar = "antrean" | "farmasi" | "jadwal-dokter" | "kamar" | "informasi" | "igd" | "gabungan";
export type Panel = "antrean" | "farmasi" | "jadwal" | "kamar" | "informasi" | "igd";
export type Tema = "gelap" | "terang" | "otomatis";
export type JenisSlide = "PENGUMUMAN" | "EDUKASI" | "INFO_OBAT" | "TARIF" | "JAM_KUNJUNG" | "GAMBAR" | "VIDEO";
export type WarnaSlide = "BRAND" | "INFO" | "SUKSES" | "PERINGATAN" | "BAHAYA";

export type PengaturanLayar = {
  teks_berjalan: string;
  pengumuman_penting: string;
  tema: Tema;
  interval_slide: number;
  interval_halaman: number;
  jam_kunjung: string;
  suara_antrean: boolean;
  farmasi_inisial: boolean;
  kapasitas_igd: number;
  geser_antiburn: boolean;
};

export type SlidePublik = {
  id: ID;
  judul: string;
  jenis: JenisSlide;
  isi: string;
  gambar_url: string | null;
  video: { tipe: "youtube" | "file"; src: string } | null;
  tarif: { nama: string; harga: number | null; keterangan: string | null }[] | null;
  warna: WarnaSlide;
  durasi_detik: number;
};

export type DataInfo = { pengaturan: Omit<PengaturanLayar, "farmasi_inisial" | "kapasitas_igd">; slides: SlidePublik[]; server_time: string };

export type OpsiLayar = {
  unit_ids: number[];
  tema: "" | Tema;
  interval_detik: number | null;
  panel: Panel[];
  jenis_antrean: "POLI" | "ADMISI" | "KASIR";
  suara: boolean;
  teks: string;
  skala: number;
  rentang: "hari" | "minggu";
};
export type ProfilPublik = { kode: string; nama: string; jenis: JenisLayar; opsi: OpsiLayar };

export type KelasKamar = {
  kelas_id: ID;
  kelas_kode: string | null;
  kelas_nama: string;
  total: number;
  terisi: number;
  tersedia: number;
  disiapkan: number;
  dipesan: number;
  rusak: number;
  isolasi_total: number;
  isolasi_tersedia: number;
};
export type DataKamar = {
  ruang: { unit_id: ID; unit_nama: string; total: number; terisi: number; tersedia: number; kelas: KelasKamar[] }[];
  per_kelas: { kelas_kode: string | null; kelas_nama: string; total: number; terisi: number; tersedia: number; isolasi_tersedia: number }[];
  total: { total: number; terisi: number; tersedia: number; disiapkan: number };
  diperbarui: string | null;
  server_time: string;
};

export type StatusJadwal = "PRAKTIK" | "BELUM_HADIR" | "BELUM_MULAI" | "CUTI" | "TIDAK_PRAKTIK" | "PENUH" | "SELESAI";
export type DokterJadwal = {
  jadwal_id: ID;
  nakes_id: ID;
  nama: string | null;
  spesialisasi: string | null;
  jam_mulai: string;
  jam_selesai: string;
  jam_datang: string | null;
  status: StatusJadwal;
  kuota: number;
  sisa: number;
  kuota_jkn: number;
  sisa_jkn: number;
  menunggu: number;
  nomor_dilayani: string | null;
};
export type JadwalHariIni = {
  tanggal: string;
  hari: string;
  poli: { unit_id: ID; unit_nama: string; dokter: DokterJadwal[] }[];
  ringkas: { total: number; praktik: number; cuti: number };
  server_time: string;
};
export type JadwalMingguan = {
  hari: { tanggal: string; hari: string; jadwal: { unit_id: ID; unit_nama: string; nama: string | null; spesialisasi: string | null; jam_mulai: string; jam_selesai: string; libur: "CUTI" | "TIDAK_PRAKTIK" | null }[] }[];
  server_time: string;
};

export type ResepPublik = { id: ID; kode: string; depo_id: ID; depo_nama: string; racikan: boolean; cito: boolean; dipanggil: boolean; loket: string | null; inisial: string | null; waktu: string };
export type DataFarmasi = {
  diproses: ResepPublik[];
  siap: ResepPublik[];
  selesai: ResepPublik[];
  jumlah: { diproses: number; siap: number; selesai: number };
  estimasi_menit: { non_racikan: number | null; racikan: number | null };
  server_time: string;
};

export type DataIgd = {
  total: number;
  menunggu: number;
  dilayani: number;
  triase: Record<"1" | "2" | "3" | "4" | "5" | "belum", number>;
  kapasitas: number | null;
  kepadatan: "NORMAL" | "PADAT" | "PENUH" | null;
  hari_ini: { total: number; selesai: number; rata_tunggu_menit: number | null };
  server_time: string;
};

// ---------------------------------------------------------------------------
// Hook data publik (TV). refetchInterval = cadangan bila socket terputus.
// ---------------------------------------------------------------------------
const ids = (u: number[]) => (u.length ? u.join(",") : undefined);
const withTime = <T extends { server_time: string }>(d: T) => {
  catatWaktuServer(d.server_time);
  return d;
};
const BASE = { retry: 2, retryDelay: 5_000, refetchOnWindowFocus: false, staleTime: 2_000 } as const;

export function useInfoLayar(layar: JenisLayar | null) {
  return useQuery({
    ...BASE,
    queryKey: ["display", "info", layar],
    queryFn: ({ signal }) => api.get<DataInfo>("/display/publik/info", { layar: layar ?? undefined }, signal).then(withTime),
    refetchInterval: 5 * 60_000,
  });
}

export function useProfilLayar(kode: string | null) {
  return useQuery({
    ...BASE,
    queryKey: ["display", "info", "profil", kode],
    queryFn: ({ signal }) => api.get<ProfilPublik>(`/display/publik/profil/${encodeURIComponent(kode ?? "")}`, undefined, signal),
    enabled: !!kode,
    // 404 = profil dihapus / kode salah → langsung pakai pengaturan bawaan (tanpa layar kosong
    // menunggu percobaan ulang). Galat jaringan tetap dicoba ulang sekali.
    retry: (n, e) => !(e instanceof ApiError && (e.status === 404 || e.status === 400)) && n < 1,
  });
}

export function useKamarPublik(unitIds: number[]) {
  return useQuery({
    ...BASE,
    queryKey: ["display", "kamar", unitIds],
    queryFn: ({ signal }) => api.get<DataKamar>("/display/publik/kamar", { unit_ids: ids(unitIds) }, signal).then(withTime),
    refetchInterval: 2 * 60_000,
  });
}

export function useJadwalHariIni(unitIds: number[]) {
  return useQuery({
    ...BASE,
    queryKey: ["display", "jadwal", "hari", unitIds],
    queryFn: ({ signal }) => api.get<JadwalHariIni>("/display/publik/jadwal", { unit_ids: ids(unitIds), rentang: "hari" }, signal).then(withTime),
    // Status "Selesai" / "Belum mulai" bergantung jam → muat ulang tiap menit.
    refetchInterval: 60_000,
  });
}

export function useJadwalMingguan(unitIds: number[], enabled = true) {
  return useQuery({
    ...BASE,
    queryKey: ["display", "jadwal", "minggu", unitIds],
    queryFn: ({ signal }) => api.get<JadwalMingguan>("/display/publik/jadwal", { unit_ids: ids(unitIds), rentang: "minggu" }, signal).then(withTime),
    refetchInterval: 10 * 60_000,
    enabled,
  });
}

export function useFarmasiPublik(unitIds: number[]) {
  return useQuery({
    ...BASE,
    queryKey: ["display", "farmasi", unitIds],
    queryFn: ({ signal }) => api.get<DataFarmasi>("/display/publik/farmasi", { unit_ids: ids(unitIds) }, signal).then(withTime),
    refetchInterval: 60_000,
  });
}

export function useIgdPublik() {
  return useQuery({
    ...BASE,
    queryKey: ["display", "igd"],
    queryFn: ({ signal }) => api.get<DataIgd>("/display/publik/igd", undefined, signal).then(withTime),
    refetchInterval: 60_000,
  });
}
