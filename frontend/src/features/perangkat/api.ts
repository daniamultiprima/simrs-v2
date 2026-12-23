/**
 * API GATEWAY PERANGKAT MEDIS (IHE PCD-01) & NURSE CALL — /api/v1/perangkat (N3-13).
 */
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

export type NilaiPerangkat = { nilai: number; satuan: string; kode_mdc: number | null; ref_id: string; waktu: string; perangkat_id: number; perangkat_kode: string };
export type PompaPerangkat = { perangkat_id: number; perangkat_kode: string; perangkat_nama?: string; laju_ml_jam: number; waktu: string };
export type StatusAntrian = "MENUNGGU" | "DISETUJUI" | "DITOLAK" | "KEDALUWARSA";
export type Antrian = {
  id: number;
  kunjungan_id: number;
  pasien_id: number;
  unit_id: number;
  unit_nama: string;
  tempat_tidur_id: number | null;
  bed_kode: string | null;
  kamar_nama: string | null;
  no_rm: string | null;
  pasien_nama: string;
  no_registrasi: string;
  slot_mulai: string;
  waktu_observasi: string;
  nilai: Record<string, NilaiPerangkat>;
  pompa: PompaPerangkat[];
  perangkat_ids: number[];
  peringatan: string[];
  identitas_cocok: number | null;
  no_rm_pesan: string | null;
  jumlah_pesan: number;
  status: StatusAntrian;
  nilai_final: { observasi: Record<string, number | string> | null; titrasi: { infus_id: number; perangkat_id: number; laju_ml_jam: number }[] } | null;
  diubah_perawat: number;
  alasan_tolak: string | null;
  icu_observasi_id: number | null;
  validator_nama: string | null;
  divalidasi_at: string | null;
  lewat_batas: boolean;
  infus_berjalan?: { id: number; obat: string; kategori: string; satuan_dosis: string }[];
  perangkat?: { id: number; kode: string; nama: string; jenis: string }[];
};
export type Perangkat = {
  id: number;
  kode: string;
  nama: string;
  jenis: "MONITOR" | "VENTILATOR" | "POMPA_INFUS" | "POMPA_SYRINGE" | "LAINNYA";
  merek: string | null;
  model: string | null;
  no_seri: string | null;
  unit_id: number;
  unit_nama: string;
  tempat_tidur_id: number | null;
  bed_kode: string | null;
  kamar_nama: string | null;
  aktif: number;
  catatan: string | null;
  terakhir_data_at: string | null;
};
export type PetaMdc = { id: number; kode_mdc: number | null; ref_id: string | null; parameter: string; prioritas: number; keterangan: string | null; aktif: number };
export type Lokasi = { id: number; nama: string; jenis: string; kamar: { id: number; kode: string; nama: string; beds: { id: number; kode: string }[] }[] };
export type Referensi = { parameter: { kode: string; label: string }[]; jenis_perangkat: string[]; jenis_event: string[] };

export type StatusPanggilan = "AKTIF" | "DITANGGAPI" | "HADIR" | "SELESAI" | "BATAL" | "KEDALUWARSA";
export type Panggilan = {
  id: number;
  titik_id: number;
  titik_kode: string;
  titik_nama: string;
  jenis_titik: "BED" | "TOILET" | "KAMAR";
  unit_id: number;
  unit_nama: string;
  kamar_nama: string | null;
  bed_kode: string | null;
  tempat_tidur_id: number | null;
  kunjungan_id: number | null;
  pasien_nama: string | null;
  no_rm: string | null;
  jenis: "PANGGIL" | "DARURAT" | "TOILET";
  status: StatusPanggilan;
  sumber: string;
  dipanggil_at: string;
  ditanggapi_at: string | null;
  hadir_at: string | null;
  selesai_at: string | null;
  respon_detik: number | null;
  durasi_detik: number | null;
  ditutup_oleh: string | null;
  petugas_eksternal: string | null;
  ditanggapi_nama: string | null;
  hadir_nama: string | null;
  selesai_nama: string | null;
  catatan: string | null;
};
export type PanggilanAktif = { rows: Panggilan[]; target_respon_detik: number; server_waktu: string };
export type StatRespon = {
  jumlah: number;
  darurat: number;
  toilet: number;
  ditangani: number;
  tidak_tertangani: number;
  batal: number;
  terbuka: number;
  rata_detik: number | null;
  median_detik: number | null;
  p90_detik: number | null;
  maks_detik: number | null;
  persen_dalam_target: number | null;
};
export type LaporanNurseCall = {
  periode: { dari: string; sampai: string };
  target_respon_detik: number;
  total: StatRespon;
  per_unit: (StatRespon & { unit_id: number; unit_nama: string })[];
  per_shift: (StatRespon & { unit_id: number; unit_nama: string; shift: string; shift_nama: string })[];
};
export type CakupanK04 = {
  hari: number;
  ringkasan: { kamar: number; kamar_lengkap: number; tt: number; tt_bertitik: number; tt_berfungsi: number };
  kamar: { kamar_id: number; kamar_kode: string; kamar_nama: string; unit_id: number; unit_nama: string; jumlah_tt: number; tt_bertitik: number; tt_berfungsi: number; tt_tanpa_titik: string[]; lengkap: boolean }[];
};
export type Titik = {
  id: number;
  kode: string;
  kode_hl7: string | null;
  nama: string;
  jenis_titik: "BED" | "TOILET" | "KAMAR";
  unit_id: number;
  unit_nama: string;
  kamar_id: number | null;
  kamar_nama: string | null;
  tempat_tidur_id: number | null;
  bed_kode: string | null;
  aktif: number;
  terakhir_event_at: string | null;
};
export type EventLog = { id: number; sumber: string; id_eksternal: string | null; titik_kode: string; jenis_event: string; waktu_event: string; panggilan_id: number | null; hasil: "DIPROSES" | "DIABAIKAN" | "GALAT"; pesan: string | null; remote: string | null; created_at: string };

export const STATUS_ANTRIAN: Record<StatusAntrian, { label: string; tone: Tone }> = {
  MENUNGGU: { label: "Menunggu validasi", tone: "warning" },
  DISETUJUI: { label: "Disetujui", tone: "success" },
  DITOLAK: { label: "Ditolak", tone: "danger" },
  KEDALUWARSA: { label: "Kedaluwarsa", tone: "neutral" },
};
export const STATUS_PANGGILAN: Record<StatusPanggilan, { label: string; tone: Tone }> = {
  AKTIF: { label: "Memanggil", tone: "danger" },
  DITANGGAPI: { label: "Ditanggapi", tone: "warning" },
  HADIR: { label: "Petugas hadir", tone: "info" },
  SELESAI: { label: "Selesai", tone: "success" },
  BATAL: { label: "Batal", tone: "neutral" },
  KEDALUWARSA: { label: "Tidak tertangani", tone: "danger" },
};
export const JENIS_PANGGILAN: Record<Panggilan["jenis"], { label: string; tone: Tone }> = {
  PANGGIL: { label: "Panggilan", tone: "warning" },
  DARURAT: { label: "DARURAT", tone: "danger" },
  TOILET: { label: "Kamar mandi", tone: "accent" },
};
export const LABEL_JENIS_PERANGKAT: Record<Perangkat["jenis"], string> = {
  MONITOR: "Monitor pasien",
  VENTILATOR: "Ventilator",
  POMPA_INFUS: "Pompa infus",
  POMPA_SYRINGE: "Pompa syringe",
  LAINNYA: "Lainnya",
};
export const LABEL_JENIS_TITIK: Record<Titik["jenis_titik"], string> = { BED: "Tempat tidur", TOILET: "Kamar mandi / toilet", KAMAR: "Kamar" };

/** Detik → "2 mnt 05 dtk". */
export function durasi(detik: number | null | undefined) {
  if (detik == null) return "-";
  const m = Math.floor(detik / 60);
  const s = Math.round(detik % 60);
  return m ? `${m} mnt ${String(s).padStart(2, "0")} dtk` : `${s} dtk`;
}

export const perangkatKeys = {
  semua: ["perangkat"] as const,
  antrian: (q: Record<string, string>) => ["perangkat", "antrian", q] as const,
  aktif: (unitId?: number | null) => ["perangkat", "nurse-call", "aktif", unitId ?? null] as const,
};

export function useReferensi() {
  return useQuery({ queryKey: ["perangkat", "referensi"], queryFn: () => api.get<Referensi>("/perangkat/referensi"), staleTime: 10 * 60_000 });
}
export function useLokasi(enabled = true) {
  return useQuery({ queryKey: ["perangkat", "lokasi"], queryFn: () => api.get<Lokasi[]>("/perangkat/lokasi"), staleTime: 5 * 60_000, enabled });
}
/** Panggilan nurse call terbuka (dibagi bed board, manajemen bed, halaman nurse call). */
export function useNurseCallAktif(enabled = true, unitId?: number | null) {
  return useQuery({
    queryKey: perangkatKeys.aktif(unitId),
    queryFn: () => api.get<PanggilanAktif>("/perangkat/nurse-call/aktif", unitId ? { unit_id: unitId } : undefined),
    enabled,
    refetchInterval: 60_000,
  });
}
