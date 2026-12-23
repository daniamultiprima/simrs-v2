/**
 * ROOT LAYOUT — membungkus seluruh halaman.
 *
 * - Memuat font (5 pilihan font branding; hanya yang dipakai yang diunduh browser)
 * - Menyuntikkan warna brand RS sebagai CSS variable sejak render pertama
 *   (tidak ada kedipan warna default)
 * - Memasang provider global (data, tema, branding, notifikasi)
 */
import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans, Inter, Poppins, Nunito, Manrope } from "next/font/google";
import NextTopLoader from "nextjs-toploader";
import { AppProviders } from "@/components/providers/app-providers";
import { brandingVars } from "@/lib/branding";
import { themeInitScript, type ThemeChoice } from "@/lib/theme";
import { getPublicSettings } from "@/lib/settings-server";
import "./globals.css";

const jakarta = Plus_Jakarta_Sans({ subsets: ["latin"], variable: "--font-jakarta", display: "swap" });
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap", preload: false });
const poppins = Poppins({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-poppins", display: "swap", preload: false });
const nunito = Nunito({ subsets: ["latin"], variable: "--font-nunito", display: "swap", preload: false });
const manrope = Manrope({ subsets: ["latin"], variable: "--font-manrope", display: "swap", preload: false });

export async function generateMetadata(): Promise<Metadata> {
  const { rumah_sakit, branding, aplikasi } = await getPublicSettings();
  // Judul tab, favicon & ikon aplikasi diatur Super Admin (Konsol Sistem → Aplikasi).
  const judul = aplikasi?.judul_tab || rumah_sakit.nama;
  const favicon = aplikasi?.favicon_url || branding.logo_url;
  return {
    title: { default: judul, template: `%s · ${aplikasi?.judul_tab || rumah_sakit.nama_singkat || rumah_sakit.nama}` },
    description: `${aplikasi?.nama_aplikasi || "SIMRS"} — ${rumah_sakit.nama}`,
    applicationName: aplikasi?.nama_aplikasi || "SIMRS",
    icons: favicon ? { icon: favicon, apple: aplikasi?.ikon_aplikasi_url || favicon } : undefined,
    robots: { index: false, follow: false }, // aplikasi internal, jangan diindeks mesin pencari
  };
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0b0f17" },
  ],
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const settings = await getPublicSettings();
  const fallbackTheme = (settings.branding.tema_default ?? "sistem") as ThemeChoice;

  return (
    <html
      lang="id"
      suppressHydrationWarning
      className={`${jakarta.variable} ${inter.variable} ${poppins.variable} ${nunito.variable} ${manrope.variable} h-full antialiased`}
      style={brandingVars(settings.branding) as React.CSSProperties}
    >
      <head>
        {/* Pasang class .dark sebelum halaman tampil (anti kedip). */}
        <script dangerouslySetInnerHTML={{ __html: themeInitScript(fallbackTheme) }} />
      </head>
      <body className="min-h-full font-sans text-[15px] leading-relaxed">
        {/* Bilah progres di atas layar saat pindah halaman — warna mengikuti brand RS. */}
        <NextTopLoader color="var(--brand)" height={3} showSpinner={false} crawlSpeed={150} speed={250} shadow="0 0 8px var(--brand)" zIndex={2000} />
        <AppProviders settings={settings}>{children}</AppProviders>
      </body>
    </html>
  );
}
