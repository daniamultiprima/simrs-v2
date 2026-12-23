"use client";

/**
 * TELEKONSULTASI & TELE-EKSPERTISE — hook data (/api/v1/telekonsultasi).
 */
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";
import type { AksesPanggilan, IceServer } from "@/components/video/call-engine";

export type StatusSesi = "TERJADWAL" | "DIBUKA" | "BERLANGSUNG" | "SELESAI" | "BATAL" | "TIDAK_HADIR";
export const STATUS_SESI: Record<StatusSesi, { label: string; tone: Tone }> = {
  TERJADWAL: { label: "Terjadwal", tone: "neutral" },
  DIBUKA: { label: "Ruang dibuka", tone: "info" },
  BERLANGSUNG: { label: "Berlangsung", tone: "primary" },
  SELESAI: { label: "Selesai", tone: "success" },
  BATAL: { label: "Batal", tone: "danger" },
  TIDAK_HADIR: { label: "Tidak hadir", tone: "warning" },
};

export type SesiTele = {
  id: number;
  no_sesi: string;
  /** VIDEO (bawaan) | CHAT (konsultasi lewat pesan). */
  jenis?: "VIDEO" | "CHAT";
  booking_id: number | null;
  kode_booking: string | null;
  pasien_id: number;
  no_rm: string;
  pasien_nama: string;
  jenis_kelamin: string;
  tanggal_lahir: string;
  unit_id: number;
  unit_nama: string;
  nakes_id: number;
  dokter_nama: string;
  penjamin_nama: string;
  jadwal_mulai: string;
  jadwal_selesai: string;
  keluhan: string | null;
  kunjungan_id: number | null;
  no_registrasi: string | null;
  /** Status kunjungan RME yang dibentuk saat ruang dibuka (null bila belum ada). */
  kunjungan_status: string | null;
  status: StatusSesi;
  persetujuan_at: string | null;
  persetujuan_versi: string | null;
  persetujuan_wali: number;
  dibuka_at: string | null;
  mulai_at: string | null;
  selesai_at: string | null;
  durasi_detik: number | null;
  catatan: string | null;
  alasan_batal: string | null;
  dibatalkan_oleh: "PASIEN" | "PETUGAS" | null;
};
export type DetailSesi = SesiTele & {
  log: { id: number; peristiwa: string; pelaku: string; catatan: string | null; created_at: string; pengguna_nama: string | null }[];
  tagihan: { id: number; no_tagihan: string; status: string; sisa: number; dapat_dibayar_online: boolean } | null;
  bisa_layani: boolean;
};
export type PenyediaVideo = "BAWAAN" | "JITSI" | "URL_TEMPLATE";
/**
 * Akses ruang video dari POST /sesi/:id/buka|gabung (petugas) atau portal /sesi/:id/gabung (pasien).
 * BAWAAN: panggilan WebRTC di dalam SIMRS (token namespace /tele + ICE servers; url null).
 * JITSI / URL_TEMPLATE: tautan dibuka di tab baru.
 */
export type TautanVideo = {
  penyedia?: PenyediaVideo;
  url: string | null;
  berToken: boolean;
  kedaluwarsa_menit: number | null;
  token?: string;
  ice_servers?: IceServer[];
  turn?: "NONE" | "COTURN" | "CLOUDFLARE";
  peran?: "DOKTER" | "PASIEN";
  status?: StatusSesi;
};
export const tautanBawaan = (t: TautanVideo): boolean => t.penyedia === "BAWAAN" && Boolean(t.token);
export const aksesDari = (t: TautanVideo): AksesPanggilan => ({ token: t.token ?? "", ice_servers: t.ice_servers ?? [] });

export type PengaturanTele = {
  aktif: boolean;
  unit_ids: number[];
  durasi_menit: number;
  buka_sebelum_menit: number;
  wajib_lunas_sebelum_gabung: boolean;
  /** Pasien membayar jasa konsultasi dari portal sebelum dokter membuka ruang. */
  bayar_di_muka?: boolean;
  /** Kode layanan tarif jasa konsultasi telemedisin. */
  layanan_tarif?: string;
  /** Ruang boleh dibuka kapan saja (abaikan tanggal/jam sesi). */
  abaikan_jadwal?: boolean;
  /** Kelas Encounter SATUSEHAT kunjungan telekonsultasi: AMB (bawaan, terdokumentasi) / VR (virtual). */
  kelas_encounter_satusehat: "AMB" | "VR";
  teks_persetujuan: string;
  versi_persetujuan: string;
  unit: { id: number; nama: string }[];
  // ---- mode CHAT ----
  chat_aktif?: boolean;
  chat_layanan_tarif?: string;
  chat_mode_durasi?: "SEJAK_BALASAN" | "SAMPAI_DITUTUP";
  chat_durasi_menit?: number;
  chat_pengingat_menit?: number;
  chat_tutup_otomatis?: boolean;
  chat_ingatkan_dokter_menit?: number;
  chat_lampiran_maks_mb?: number;
  chat_lampiran_tipe?: ("image" | "pdf")[];
  chat_maks_aktif_per_dokter?: number;
  chat_dokter_jaga_ids?: number[];
};

export function usePengaturanTele() {
  return useQuery({ queryKey: ["tele", "pengaturan"], queryFn: () => api.get<PengaturanTele>("/telekonsultasi/pengaturan") });
}

/** Buka tautan ruang video (JITSI/URL_TEMPLATE) di tab baru (tanpa referrer — tautan memuat token peserta). */
export function bukaTautan(t: TautanVideo) {
  if (t.url) window.open(t.url, "_blank", "noopener,noreferrer");
}

export const durasiTeks = (detik: number | null | undefined) => {
  if (detik === null || detik === undefined) return "-";
  const m = Math.floor(Number(detik) / 60);
  const s = Number(detik) % 60;
  return `${m} mnt ${String(s).padStart(2, "0")} dtk`;
};

// ---- Tele-ekspertise ---------------------------------------------------------------------------
export type StatusEks = "DIKIRIM" | "DITERIMA" | "DITUNDA" | "STABILISASI" | "DITOLAK" | "DIJAWAB" | "SELESAI" | "BATAL";
export const STATUS_EKS: Record<StatusEks, { label: string; tone: Tone }> = {
  DIKIRIM: { label: "Menunggu pengampu", tone: "warning" },
  DITERIMA: { label: "Diterima", tone: "info" },
  DITUNDA: { label: "Ditunda", tone: "warning" },
  STABILISASI: { label: "Stabilisasi dulu", tone: "accent" },
  DITOLAK: { label: "Ditolak", tone: "danger" },
  DIJAWAB: { label: "Dijawab", tone: "success" },
  SELESAI: { label: "Selesai", tone: "neutral" },
  BATAL: { label: "Batal", tone: "neutral" },
};
export const URGENSI: Record<string, { label: string; tone: Tone }> = {
  BIASA: { label: "Biasa", tone: "neutral" },
  SEGERA: { label: "Segera", tone: "warning" },
  GAWAT: { label: "Gawat", tone: "danger" },
};

export type Mitra = {
  id: number;
  kode: string;
  kode_kami: string | null;
  nama: string;
  peran: "PENGAMPU" | "DIAMPU" | "KEDUANYA";
  mode: "MANUAL" | "API";
  base_url: string | null;
  layanan: string | null;
  kontak: string | null;
  aktif: number;
  rahasia_terisi: boolean;
  updated_at: string;
};

export type EkspertiseRingkas = {
  id: number;
  no_permintaan: string;
  arah: "KELUAR" | "MASUK";
  mitra_id: number;
  mitra_nama: string;
  mitra_mode: "MANUAL" | "API";
  kunjungan_id: number | null;
  no_registrasi: string | null;
  no_rm: string | null;
  pasien_nama: string | null;
  pasien_inisial: string | null;
  pasien_umur_tahun: number | null;
  pasien_jk: "L" | "P" | null;
  layanan: string;
  urgensi: "BIASA" | "SEGERA" | "GAWAT";
  status: StatusEks;
  status_at: string | null;
  saran_rujuk: number;
  sinkron: "TIDAK_PERLU" | "MENUNGGU" | "TERKIRIM" | "GAGAL";
  peminta_nama: string | null;
  penjawab_nama: string | null;
  created_at: string;
};
export type Ekspertise = EkspertiseRingkas & {
  ref_mitra: string | null;
  no_mitra: string | null;
  pasien_id: number | null;
  konsul_id: number | null;
  no_konsul: string | null;
  rujukan_id: number | null;
  no_rujukan: string | null;
  pasien_umur_hari: number | null;
  pertanyaan: string;
  ringkasan_klinis: string | null;
  diagnosa_kerja: string | null;
  alasan_status: string | null;
  jawaban_temuan: string | null;
  jawaban_rekomendasi: string | null;
  dijawab_at: string | null;
  lampiran: { id: number; jenis: string; judul: string; isi: string; created_at: string }[];
  log: { id: number; status: string; catatan: string | null; pelaku: string | null; created_at: string }[];
  outbox: { id: number; jenis: string; status: string; percobaan: number; berikutnya_at: string; galat: string | null; terkirim_at: string | null }[];
};

export const umurPasienEks = (e: { pasien_umur_tahun: number | null; pasien_umur_hari?: number | null }) =>
  e.pasien_umur_tahun === null ? "-" : e.pasien_umur_tahun >= 1 ? `${e.pasien_umur_tahun} th` : e.pasien_umur_hari != null ? `${e.pasien_umur_hari} hari` : "< 1 th";
