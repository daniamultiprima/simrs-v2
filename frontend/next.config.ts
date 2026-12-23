/**
 * Konfigurasi Next.js.
 *
 * Frontend & backend berjalan di port berbeda saat development
 * (3000 & 4000). Rewrites di bawah membuat browser cukup bicara ke satu
 * origin (frontend), lalu Next.js meneruskan /api/* ke backend. Hasilnya:
 *  - cookie login bersifat first-party (lebih aman, tidak perlu CORS)
 *  - URL backend tidak terlihat oleh pengguna
 */
import type { NextConfig } from "next";

const BACKEND_URL = process.env.BACKEND_URL ?? "http://localhost:4000";

/**
 * HEADER KEAMANAN (OWASP Secure Headers).
 *
 * Content-Security-Policy: hanya memuat skrip/gaya/gambar dari aplikasi sendiri.
 * Catatan teknis: aplikasi memakai Partial Prerendering (cacheComponents), yang
 * TIDAK kompatibel dengan CSP berbasis nonce (lihat dokumentasi Next.js
 * "Content Security Policy"). Karena itu script-src memakai 'unsafe-inline' untuk
 * skrip inline Next.js, TANPA 'unsafe-eval' di produksi, dan semua sumber
 * eksternal diblokir. Perlindungan XSS utama: React meng-escape output,
 * sanitasi HTML editor teks, dan validasi server.
 */
const isDev = process.env.NODE_ENV !== "production";
// Aktifkan HSTS & upgrade-insecure-requests hanya bila aplikasi diakses via HTTPS.
const httpsOnly = process.env.ENABLE_HSTS === "true";
// Socket.IO di host terpisah (opsional) perlu diizinkan di connect-src.
const socketOrigin = (() => {
  try {
    return process.env.NEXT_PUBLIC_SOCKET_URL ? new URL(process.env.NEXT_PUBLIC_SOCKET_URL).origin : "";
  } catch {
    return "";
  }
})();
const wsOrigin = socketOrigin ? `${socketOrigin} ${socketOrigin.replace(/^http/, "ws")}` : "";

const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  // blob: dibutuhkan viewer PDF/gambar/DICOM untuk membaca berkas yang SUDAH diunduh ke memori browser.
  `connect-src 'self' blob:${isDev ? " ws: wss:" : ""} ${wsOrigin}`.trim(),
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "frame-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
  ...(httpsOnly ? ["upgrade-insecure-requests"] : []),
].join("; ");

/** CSP layar TV: sama dengan `csp`, plus video https & embed YouTube tanpa cookie. */
const cspDisplay = csp
  .replace("media-src 'self' blob:", "media-src 'self' blob: https:")
  .replace("frame-src 'self' blob:", "frame-src 'self' blob: https://www.youtube-nocookie.com");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  // Kamera hanya untuk aplikasi sendiri (foto pasien, pindai QR); mikrofon hanya untuk aplikasi sendiri
  // (AI scribe N3-02 — perekaman konsultasi setelah persetujuan pasien; browser tetap meminta izin pengguna);
  // fitur lain dimatikan.
  { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(), payment=(), usb=(), serial=(), bluetooth=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "X-DNS-Prefetch-Control", value: "off" },
  ...(httpsOnly ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }] : []),
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Seluruh area aplikasi sengaja menunggu verifikasi sesi (AppShell) sebelum
  // merender halaman — UI rekam medis tidak boleh tampil sebelum otorisasi.
  // Validasi "instant navigation" otomatis (insight dev) jadi tidak relevan,
  // sehingga hanya segmen yang menulis `export const instant` yang divalidasi.
  experimental: {
    instantInsights: { validationLevel: "manual-warning" },
  },
  poweredByHeader: false,
  // Socket.IO memakai path "/socket.io/" (dengan garis miring di akhir).
  // Tanpa opsi ini Next.js me-redirect ke "/socket.io" dan koneksi realtime gagal.
  skipTrailingSlashRedirect: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // Alamat lama yang diganti ke istilah baku — bookmark pengguna tetap berfungsi.
  async redirects() {
    return [
      // "/" → dashboard di level konfigurasi (bukan redirect() di page) — tidak memicu
      // galat validasi "instant navigation" Cache Components di mode dev.
      { source: "/", destination: "/dashboard", permanent: false },
      { source: "/logistik/amprahan", destination: "/logistik/permintaan-unit", permanent: true },
      // Menu "Retur Pemasok" = tab Retur di Penerimaan. Redirect di level konfigurasi (HTTP 307) — redirect() di page
      // baru berjalan setelah cangkang aplikasi dimuat & dihidrasi, sehingga halaman dimuat dua kali (±9 dtk di HP).
      { source: "/logistik/retur", destination: "/logistik/penerimaan?tab=retur", permanent: false },
    ];
  },
  async rewrites() {
    return [
      { source: "/api/v1/:path*", destination: `${BACKEND_URL}/api/v1/:path*` },
      { source: "/files/:path*", destination: `${BACKEND_URL}/files/:path*` },
      { source: "/socket.io/", destination: `${BACKEND_URL}/socket.io/` },
      { source: "/socket.io/:path+", destination: `${BACKEND_URL}/socket.io/:path+` },
    ];
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Layar TV publik (/display/*): slide video dari admin — berkas https (diperiksa
      // core/url-guard di server) & YouTube via youtube-nocookie. CSP lain tetap sama;
      // entri ini menimpa header CSP di atas hanya untuk /display.
      { source: "/display/:path*", headers: [{ key: "Content-Security-Policy", value: cspDisplay }] },
    ];
  },
};

export default nextConfig;
