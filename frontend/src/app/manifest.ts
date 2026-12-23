/**
 * MANIFEST PWA — aplikasi bisa "dipasang" di HP/tablet/PC (Tambahkan ke layar utama)
 * dan terbuka seperti aplikasi tanpa bilah browser. Nama, ikon & warna mengikuti
 * Konsol Super Admin → Aplikasi/Tampilan (di-cache ±1 menit, lihat settings-server).
 */
import type { MetadataRoute } from "next";
import { getPublicSettings } from "@/lib/settings-server";

/** Tebak tipe MIME ikon dari ekstensinya. */
const iconType = (url: string) => (/\.svg(\?|$)/i.test(url) ? "image/svg+xml" : /\.webp(\?|$)/i.test(url) ? "image/webp" : /\.jpe?g(\?|$)/i.test(url) ? "image/jpeg" : "image/png");

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const { rumah_sakit, branding, aplikasi } = await getPublicSettings();
  const nama = aplikasi?.nama_aplikasi && aplikasi.nama_aplikasi !== "SIMRS" ? aplikasi.nama_aplikasi : `SIMRS ${rumah_sakit.nama_singkat || rumah_sakit.nama}`;
  const ikon = aplikasi?.ikon_aplikasi_url || branding.logo_url;
  const brand = /^#[0-9a-f]{6}$/i.test(branding.warna_utama) ? branding.warna_utama : "#0E7C86";
  return {
    name: nama,
    short_name: (rumah_sakit.nama_singkat || aplikasi?.nama_aplikasi || "SIMRS").slice(0, 12),
    description: `Sistem Informasi Manajemen Rumah Sakit — ${rumah_sakit.nama}`,
    id: "/",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    orientation: "any",
    lang: "id",
    background_color: "#ffffff",
    theme_color: brand,
    icons: ikon
      ? [
          { src: ikon, sizes: "192x192", type: iconType(ikon), purpose: "any" },
          { src: ikon, sizes: "512x512", type: iconType(ikon), purpose: "maskable" },
        ]
      : [{ src: "/favicon.ico", sizes: "any", type: "image/x-icon" }],
    categories: ["medical", "productivity"],
    shortcuts: [
      // N2-30: aplikasi petugas — worklist DPJP/perawat (notifikasi push membuka halaman ini).
      { name: "Pasien Saya", url: "/pasien-saya" },
      { name: "Pendaftaran", url: "/pendaftaran/baru" },
      { name: "Antrean", url: "/antrean" },
      { name: "Data Pasien", url: "/pasien" },
    ],
  };
}
