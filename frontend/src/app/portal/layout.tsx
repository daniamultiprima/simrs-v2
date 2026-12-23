/**
 * /portal — PORTAL PASIEN (publik, login OTP sendiri; terpisah dari login petugas).
 * Mobile-first & dapat dipasang sebagai aplikasi (PWA: manifest khusus portal, ikon PNG, service worker /sw-portal.mjs).
 * Bilingual Indonesia/Inggris (N3-18): PortalI18nProvider berlaku untuk seluruh /portal.
 */
import type { Metadata, Viewport } from "next";
import { PortalI18nProvider } from "@/features/portal/i18n";
import { PwaPortal } from "@/features/portal/pwa-portal";

export const metadata: Metadata = {
  title: { default: "Portal Pasien", template: "%s · Portal Pasien" },
  manifest: "/portal/manifest.webmanifest",
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: "Portal Pasien", statusBarStyle: "default" },
  // Ikon layar utama iPhone/iPad (PNG 180, dibangkitkan dari warna & inisial RS).
  icons: { apple: "/portal/ikon/180" },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function PortalLayout({ children }: LayoutProps<"/portal">) {
  return (
    <PortalI18nProvider>
      {children}
      {/* PWA: service worker /sw-portal.mjs + tawaran "Pasang aplikasi" (Android) / petunjuk iOS. */}
      <PwaPortal />
    </PortalI18nProvider>
  );
}
