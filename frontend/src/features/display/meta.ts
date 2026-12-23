/**
 * Metadata layar TV (tanpa "use client" → bisa dipakai komponen server, mis. /display).
 */
import type { JenisLayar, Panel } from "./api";

// ---------------------------------------------------------------------------
// Label
// ---------------------------------------------------------------------------
export const LAYAR: { jenis: JenisLayar; label: string; deskripsi: string; ikon: string }[] = [
  { jenis: "antrean", label: "Antrean Poli / Loket", deskripsi: "Nomor dipanggil besar + suara, riwayat panggilan, jumlah menunggu per poli.", ikon: "megaphone" },
  { jenis: "farmasi", label: "Antrean Farmasi", deskripsi: "Status resep per nomor: sedang disiapkan / siap diambil, nomor dipanggil.", ikon: "pill" },
  { jenis: "jadwal-dokter", label: "Jadwal Dokter", deskripsi: "Jadwal praktik hari ini & sepekan: status praktik, cuti, sisa kuota.", ikon: "stethoscope" },
  { jenis: "kamar", label: "Ketersediaan Kamar", deskripsi: "Tempat tidur tersedia/terisi per ruang & kelas (angka SIRANAP).", ikon: "bed-double" },
  { jenis: "informasi", label: "Informasi & Pengumuman", deskripsi: "Slide bergilir: pengumuman, tarif, edukasi, jam kunjung, video.", ikon: "presentation" },
  { jenis: "igd", label: "Status IGD", deskripsi: "Jumlah pasien IGD per level triase & kepadatan (tanpa nama).", ikon: "siren" },
  { jenis: "gabungan", label: "Layar Gabungan", deskripsi: "Beberapa panel dalam satu TV, mis. antrean + kamar + jadwal.", ikon: "layout-dashboard" },
];

export const PANEL_LABEL: Record<Panel, string> = {
  antrean: "Antrean",
  farmasi: "Farmasi",
  jadwal: "Jadwal dokter",
  kamar: "Kamar",
  informasi: "Informasi",
  igd: "IGD",
};

/** URL layar dari jenis + opsi (dipakai halaman indeks & admin). */
export function urlLayar(jenis: JenisLayar, q: Record<string, string | undefined> = {}) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v) sp.set(k, v);
  const s = sp.toString();
  return `/display/${jenis}${s ? `?${s}` : ""}`;
}
