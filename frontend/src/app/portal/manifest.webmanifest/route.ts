/**
 * Manifest PWA khusus portal pasien: "Tambahkan ke layar utama" membuka /portal,
 * bukan dasbor petugas.
 */
import { getPublicSettings } from "@/lib/settings-server";

export async function GET() {
  const { rumah_sakit, branding, aplikasi } = await getPublicSettings();
  const ikon = aplikasi?.ikon_aplikasi_url || branding.logo_url;
  const brand = /^#[0-9a-f]{6}$/i.test(branding.warna_utama) ? branding.warna_utama : "#0E7C86";
  const body = {
    name: `Portal Pasien ${rumah_sakit.nama_singkat || rumah_sakit.nama}`,
    short_name: "Portal Pasien",
    description: `Booking poli, antrean, hasil & tagihan — ${rumah_sakit.nama}`,
    id: "/portal",
    start_url: "/portal/beranda",
    scope: "/portal",
    display: "standalone",
    orientation: "portrait",
    lang: "id",
    background_color: "#ffffff",
    theme_color: brand,
    // Ikon PNG 192/512 + maskable dibangkitkan dari warna & inisial RS (/portal/ikon/*) — syarat "bisa dipasang"
    // Android/Chrome. Ikon unggahan RS (ukuran tak diketahui) hanya tambahan "any".
    icons: [
      { src: "/portal/ikon/192", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/portal/ikon/512", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/portal/ikon/maskable-512", sizes: "512x512", type: "image/png", purpose: "maskable" },
      ...(ikon ? [{ src: ikon, sizes: "any", purpose: "any" }] : []),
    ],
    categories: ["medical", "health"],
    prefer_related_applications: false,
  };
  return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/manifest+json", "Cache-Control": "public, max-age=300" } });
}
