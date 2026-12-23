/**
 * Layar publik (tanpa login) — dibuka di monitor / anjungan.
 * Menu aplikasi (setelah login) TIDAK diatur di sini, melainkan di backend:
 * src/config/menus/*.js + Konsol Super Admin → Menu.
 */
export const PUBLIC_SCREENS = [
  { label: "Anjungan Ambil Antrean", href: "/kiosk", ikon: "building-2" },
  { label: "Layar Antrean (TV)", href: "/display/antrean", ikon: "monitor-speaker" },
  { label: "Layar Antrean Farmasi", href: "/display/farmasi", ikon: "clipboard-list" },
  { label: "Jadwal Dokter (TV)", href: "/display/jadwal-dokter", ikon: "stethoscope" },
  { label: "Ketersediaan Kamar (TV)", href: "/display/kamar", ikon: "bed-double" },
  { label: "Informasi & Pengumuman (TV)", href: "/display/informasi", ikon: "presentation" },
  { label: "Status IGD (TV)", href: "/display/igd", ikon: "siren" },
  { label: "Layar Gabungan (TV)", href: "/display/gabungan?panel=antrean,jadwal,kamar", ikon: "layout-dashboard" },
  { label: "Semua Layar TV", href: "/display", ikon: "monitor-play" },
];
