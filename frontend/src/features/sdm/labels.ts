/**
 * Label & warna status yang dipakai berulang di modul SDM & penggajian.
 */
import type { Tone } from "@/components/ui/badge";

export const STATUS_KEPEGAWAIAN: Record<string, string> = {
  TETAP: "Tetap",
  KONTRAK: "Kontrak (PKWT)",
  MITRA: "Mitra",
  MAGANG: "Magang",
  PARUH_WAKTU: "Paruh waktu",
};

export const PTKP_OPSI = ["TK/0", "TK/1", "TK/2", "TK/3", "K/0", "K/1", "K/2", "K/3"].map((v) => ({ value: v, label: v }));

export const STATUS_PENGAJUAN: Record<string, { label: string; tone: Tone }> = {
  DIAJUKAN: { label: "Menunggu persetujuan", tone: "warning" },
  DISETUJUI: { label: "Disetujui", tone: "success" },
  DITOLAK: { label: "Ditolak", tone: "danger" },
  BATAL: { label: "Dibatalkan", tone: "neutral" },
};

export const STATUS_PERIODE: Record<string, { label: string; tone: Tone }> = {
  DRAFT: { label: "Draft", tone: "neutral" },
  DIHITUNG: { label: "Dihitung", tone: "info" },
  DISETUJUI: { label: "Disetujui", tone: "primary" },
  DIKUNCI: { label: "Dikunci / final", tone: "success" },
};

export const STATUS_HADIR: Record<string, { label: string; tone: Tone; singkat: string }> = {
  HADIR: { label: "Hadir", tone: "success", singkat: "H" },
  TERLAMBAT: { label: "Terlambat", tone: "warning", singkat: "T" },
  ALPA: { label: "Tanpa keterangan", tone: "danger", singkat: "A" },
  CUTI: { label: "Cuti", tone: "info", singkat: "C" },
  LIBUR: { label: "Libur", tone: "neutral", singkat: "·" },
  BELUM: { label: "Belum", tone: "neutral", singkat: "–" },
};

export const JENIS_KREDENSIAL: Record<string, string> = {
  STR: "STR",
  SIP: "SIP",
  SIK: "SIK",
  SERTIFIKAT_KOMPETENSI: "Sertifikat kompetensi",
  SERTIFIKAT_PELATIHAN: "Sertifikat pelatihan",
  LAINNYA: "Lainnya",
};

export const NAMA_BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

/** "2026-11" bulan ini. */
export const bulanIni = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

/** Label sisa masa berlaku kredensial. */
export function labelBerlaku(sisa: number | null | undefined, berlaku: string | null) {
  if (!berlaku) return { label: "Seumur hidup", tone: "success" as Tone };
  if (sisa == null) return { label: berlaku, tone: "neutral" as Tone };
  if (sisa < 0) return { label: `Kedaluwarsa ${-sisa} hari`, tone: "danger" as Tone };
  if (sisa <= 90) return { label: `${sisa} hari lagi`, tone: "warning" as Tone };
  return { label: "Berlaku", tone: "success" as Tone };
}
