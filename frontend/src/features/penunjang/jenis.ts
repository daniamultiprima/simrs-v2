/**
 * KONFIGURASI JENIS PENUNJANG — satu tempat untuk label, ikon, izin, room
 * realtime, & halaman cetak setiap jenis order:
 *   Laboratorium · Radiologi · Patologi Anatomi · Mikrobiologi · Endoskopi
 *
 * Menambah jenis baru cukup di sini (dan di backend penunjang.service.js JENIS).
 */
import { Bug, Camera, FlaskConical, Microscope, ScanLine, type LucideIcon } from "lucide-react";

export type JenisOrder = "LAB" | "RADIOLOGI" | "PA" | "MIKRO" | "ENDOSKOPI";

export type JenisConfig = {
  jenis: JenisOrder;
  label: string;
  /** Judul halaman worklist. */
  judul: string;
  deskripsi: string;
  icon: LucideIcon;
  /** Awalan izin: `${izin}.lihat|order|proses|validasi`. */
  izin: string;
  /** Room socket (server: `${room}:${unitId}`). */
  room: "lab" | "radiologi";
  /** Ada tahap "sampel diambil"? */
  sampel: boolean;
  /** Path halaman cetak hasil (diikuti /:id). */
  cetak: string;
};

export const JENIS_PENUNJANG: Record<JenisOrder, JenisConfig> = {
  LAB: {
    jenis: "LAB",
    label: "Laboratorium",
    judul: "Laboratorium",
    deskripsi: "Daftar kerja pemeriksaan laboratorium — terima, ambil sampel, input & validasi hasil.",
    icon: FlaskConical,
    izin: "lab",
    room: "lab",
    sampel: true,
    cetak: "/cetak/hasil-lab",
  },
  RADIOLOGI: {
    jenis: "RADIOLOGI",
    label: "Radiologi",
    judul: "Radiologi",
    deskripsi: "Daftar kerja pemeriksaan radiologi — terima, tulis ekspertise, unggah citra, validasi.",
    icon: ScanLine,
    izin: "radiologi",
    room: "radiologi",
    sampel: false,
    cetak: "/cetak/hasil-radiologi",
  },
  PA: {
    jenis: "PA",
    label: "Patologi Anatomi",
    judul: "Patologi Anatomi",
    deskripsi: "Histopatologi, sitologi & FNAB — terima spesimen, tulis makroskopis & mikroskopis, validasi diagnosis.",
    icon: Microscope,
    izin: "pa",
    room: "lab",
    sampel: true,
    cetak: "/cetak/hasil-pa",
  },
  MIKRO: {
    jenis: "MIKRO",
    label: "Mikrobiologi",
    judul: "Mikrobiologi",
    deskripsi: "Kultur & uji sensitivitas antibiotik — catat isolat, interpretasi S/I/R, dan pantau antibiogram.",
    icon: Bug,
    izin: "mikro",
    room: "lab",
    sampel: true,
    cetak: "/cetak/hasil-mikro",
  },
  ENDOSKOPI: {
    jenis: "ENDOSKOPI",
    label: "Endoskopi",
    judul: "Endoskopi",
    deskripsi: "EGD, kolonoskopi & prosedur endoskopi lain — temuan per lokasi, galeri gambar, biopsi ke Patologi Anatomi.",
    icon: Camera,
    izin: "endoskopi",
    room: "radiologi",
    sampel: false,
    cetak: "/cetak/hasil-endoskopi",
  },
};

export const SEMUA_JENIS = Object.keys(JENIS_PENUNJANG) as JenisOrder[];
