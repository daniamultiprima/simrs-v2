/**
 * API SERAH TERIMA DINAS (SBAR) & KETERGANTUNGAN PASIEN — /api/v1/serah-terima (N3-15).
 */
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

export type Periode = "PAGI" | "SIANG" | "MALAM";
export type Kategori = "MINIMAL" | "PARSIAL" | "TOTAL";
export type StatusSt = "BELUM" | "DRAF" | "DISERAHKAN" | "DITERIMA";

export type ShiftDinas = { shift_id: number; periode: Periode; kode: string; nama: string; jam_mulai: string; jam_selesai: string };
export type ShiftInfo = {
  shifts: ShiftDinas[];
  saat_ini: { tanggal: string; shift_id: number } | null;
  master: { id: number; kode: string; nama: string; jam_mulai: string; jam_selesai: string }[];
  hari_ini: string;
};

export type PasienRuang = {
  kunjungan_id: number;
  no_registrasi: string;
  jenis: "RI" | "IGD";
  kunjungan_status: string;
  pasien_id: number;
  no_rm: string;
  pasien_nama: string;
  jenis_kelamin: "L" | "P" | null;
  tanggal_lahir: string | null;
  is_rahasia: boolean;
  bed_nama: string | null;
  serah_terima_id: number | null;
  status: StatusSt;
  diserahkan_at: string | null;
  diterima_at: string | null;
  penyerah_nama: string | null;
  penerima_nama: string | null;
  ketergantungan: Kategori | null;
  news2_skor: number | null;
};
export type DaftarRuang = {
  unit: { id: number; kode: string; nama: string; jenis: string };
  shift: ShiftDinas & { tanggal: string; mulai: string; selesai: string; berikut: { shift_id: number; tanggal: string; nama: string | null } | null };
  ringkasan: { total: number; belum: number; draf: number; diserahkan: number; diterima: number };
  pasien: PasienRuang[];
};

export type ObatJadwal = { waktu_jadwal: string; nama_obat: string; dosis: string | null; rute: string | null; is_high_alert: boolean };
export type DataOtomatis = {
  disusun_at: string;
  shift: { mulai: string; selesai: string; berikut: { mulai: string; selesai: string } | null };
  pasien: { nama: string; no_rm: string; jenis_kelamin: string | null; umur: string | null; unit_nama: string; bed: string | null; dpjp_nama: string | null; tanggal_masuk: string | null; hari_rawat: number | null; cara_masuk: string | null; keluhan_utama: string | null; alergi_teks: string | null; alergi_nka?: boolean };
  diagnosis: { kode: string; nama: string | null; tipe: string }[];
  masalah_keperawatan: { kode: string; nama: string; sejak: string }[];
  tugas_tertunda: { rencana_id: number; diagnosa: string }[];
  evaluasi_terakhir: { waktu: string; s: string | null; o: string | null; a: string | null; p: string | null; status_masalah: string | null } | null;
  alergi: { nama_zat: string; kategori: string; keparahan: string | null; kritikalitas: string | null; reaksi: string | null }[];
  risiko_jatuh: { instrumen: string; skor: number; level: "RENDAH" | "SEDANG" | "TINGGI"; waktu: string } | null;
  ttv: {
    waktu: string;
    sistolik: number | null;
    diastolik: number | null;
    nadi: number | null;
    respirasi: number | null;
    suhu: number | string | null;
    spo2: number | null;
    oksigen_tambahan: boolean;
    kesadaran: string | null;
    gcs_total: number | null;
    skala_nyeri: number | null;
    news2: { skor: number | null; risiko: string | null };
  } | null;
  ketergantungan: { kategori: Kategori; tanggal: string; shift: string } | null;
  obat: { diberikan_shift_ini: number; terlambat: ObatJadwal[]; sisa_shift_ini: ObatJadwal[]; jatuh_tempo_berikut: ObatJadwal[] };
  penunjang_tertunda: { no_order: string; jenis: string; status: string; prioritas: string; waktu_order: string; item: string | null }[];
  konsul_tertunda: { no_konsul: string; status: string; urgensi: string; waktu: string; tujuan: string }[];
};
export type Sbar = { situation: string; background: string; assessment: string; recommendation: string };
export type SerahTerima = Partial<Record<keyof Sbar, string | null>> & {
  id: number;
  kunjungan_id: number;
  unit_id: number;
  unit_nama: string;
  tanggal: string;
  shift_id: number;
  shift_nama: string;
  shift_tujuan_nama: string | null;
  mulai_shift: string;
  selesai_shift: string;
  status: Exclude<StatusSt, "BELUM">;
  catatan: string | null;
  data_otomatis: DataOtomatis | null;
  hash_isi: string | null;
  diserahkan_oleh: number | null;
  diserahkan_at: string | null;
  penyerah_nama: string | null;
  penyerah_nakes: string | null;
  diterima_at: string | null;
  penerima_nama: string | null;
  penerima_nakes: string | null;
  metode_verifikasi: string | null;
  catatan_penerima: string | null;
  dikembalikan_alasan: string | null;
  adendum: { id: number; isi: string; created_at: string; penulis_nama: string; penulis_nakes: string | null }[];
};
export type DetailKunjungan = {
  kunjungan: { id: number; no_registrasi: string; no_rm: string; pasien_nama: string; jenis: string; status: string; unit_id: number };
  shift: ShiftDinas & { tanggal: string; mulai: string; selesai: string };
  serah_terima: SerahTerima | null;
  otomatis: DataOtomatis;
  draf: Sbar;
};

export type Kriteria = { kode: string; kategori: Kategori; teks: string };
export type InstrumenKetergantungan = { kriteria: Kriteria[]; koefisien: Record<Kategori, Record<Periode, number>>; label: Record<Kategori, string> };
export type PenilaianKetergantungan = {
  id: number;
  tanggal: string;
  shift_id: number;
  shift_nama: string;
  periode: Periode;
  kriteria: string[];
  jumlah: Record<Kategori, number>;
  kategori: Kategori;
  catatan: string | null;
  created_at: string;
  updated_at: string;
  penilai_nama: string;
  unit_nama: string;
};
export type StatusKebutuhan = "KURANG" | "SESUAI" | "LEBIH" | "BELUM_LENGKAP";
export type BarisKebutuhan = {
  tanggal: string;
  shift_id: number;
  shift_nama: string;
  periode: Periode;
  mulai: string;
  selesai: string;
  jumlah_pasien: number;
  MINIMAL: number;
  PARSIAL: number;
  TOTAL: number;
  belum_dinilai: number;
  dibawa: number;
  jam_perawat: number;
  kebutuhan: number;
  terjadwal: number;
  selisih: number;
  status: StatusKebutuhan;
};
export type KebutuhanShift = BarisKebutuhan & {
  unit: { id: number; nama: string };
  pasien: { kunjungan_id: number; no_rm: string; pasien_nama: string; bed_nama: string | null; kategori: Kategori | null; sumber: "SHIFT_INI" | "DIBAWA" | "BELUM" }[];
  perawat: string[];
};
export type RekapKebutuhan = {
  unit: { id: number; nama: string };
  dari: string;
  sampai: string;
  baris: BarisKebutuhan[];
  ringkasan: { shift: number; kurang: number; lebih: number; belum_dinilai: number } & Record<Kategori, number>;
};

export const STATUS_ST: Record<StatusSt, { label: string; tone: Tone }> = {
  BELUM: { label: "Belum disusun", tone: "neutral" },
  DRAF: { label: "Draf", tone: "warning" },
  DISERAHKAN: { label: "Diserahkan", tone: "info" },
  DITERIMA: { label: "Diterima", tone: "success" },
};
export const KATEGORI: Record<Kategori, { label: string; tone: Tone }> = {
  MINIMAL: { label: "Minimal", tone: "success" },
  PARSIAL: { label: "Parsial", tone: "warning" },
  TOTAL: { label: "Total", tone: "danger" },
};
export const STATUS_KEBUTUHAN: Record<StatusKebutuhan, { label: string; tone: Tone }> = {
  KURANG: { label: "Kurang", tone: "danger" },
  SESUAI: { label: "Sesuai", tone: "success" },
  LEBIH: { label: "Lebih", tone: "info" },
  BELUM_LENGKAP: { label: "Penilaian belum lengkap", tone: "warning" },
};
export const LABEL_PERIODE: Record<Periode, string> = { PAGI: "Pagi", SIANG: "Siang", MALAM: "Malam" };

export const useShiftDinas = () => useQuery({ queryKey: ["serah-terima", "shift"], queryFn: () => api.get<ShiftInfo>("/serah-terima/shift"), staleTime: 60_000 });
export const useUnitRawat = (termasukIgd = true) =>
  useQuery({
    queryKey: ["unit", "serah-terima", termasukIgd],
    queryFn: () => api.get<{ value: number; label: string }[]>("/master/unit/options", { jenis: [...["RAWAT_INAP", "ICU", "HCU", "ICCU", "NICU", "PICU", "PERINATOLOGI", "JIWA", "VK"], ...(termasukIgd ? ["IGD"] : [])] }),
    staleTime: 10 * 60_000,
  });
/** Instrumen hanya dimuat saat dialog penilaian dibuka (peran tanpa izin ketergantungan tidak memanggilnya). */
export const useInstrumen = (enabled = true) =>
  useQuery({ queryKey: ["serah-terima", "kriteria"], queryFn: () => api.get<InstrumenKetergantungan>("/serah-terima/ketergantungan/kriteria"), staleTime: Infinity, enabled });

export const useDaftarRuang = (unit: string, tanggal: string, shiftId: string, enabled = true) =>
  useQuery({
    queryKey: ["serah-terima", "ruang", unit, tanggal, shiftId],
    queryFn: () => api.get<DaftarRuang>("/serah-terima/ruang", { unit_id: unit, tanggal, shift_id: shiftId }),
    enabled: Boolean(unit && tanggal && shiftId) && enabled,
  });
export const useDetailKunjungan = (kid: number | null, tanggal: string, shiftId: string) =>
  useQuery({
    queryKey: ["serah-terima", "kunjungan", kid, tanggal, shiftId],
    queryFn: () => api.get<DetailKunjungan>(`/serah-terima/kunjungan/${kid}`, { tanggal, shift_id: shiftId }),
    enabled: Boolean(kid && tanggal && shiftId),
  });
export const useKebutuhanShift = (unit: string, tanggal: string, shiftId: string, enabled = true) =>
  useQuery({
    queryKey: ["serah-terima", "kebutuhan", unit, tanggal, shiftId],
    queryFn: () => api.get<KebutuhanShift>("/serah-terima/ketergantungan/ruang", { unit_id: unit, tanggal, shift_id: shiftId }),
    enabled: Boolean(unit && tanggal && shiftId) && enabled,
  });
export const useRiwayatKetergantungan = (kid: number | null) =>
  useQuery({ queryKey: ["serah-terima", "ketergantungan", kid], queryFn: () => api.get<PenilaianKetergantungan[]>(`/serah-terima/ketergantungan/kunjungan/${kid}`), enabled: Boolean(kid) });
