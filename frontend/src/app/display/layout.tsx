/**
 * Tata letak layar TV publik (/display/*) — hanya memuat gaya khusus TV.
 * Halaman di bawahnya tidak memerlukan login (lihat PUBLIC_PREFIXES di src/proxy.ts)
 * dan hanya membaca endpoint /display/publik/* yang berisi data agregat tanpa
 * identitas pasien.
 */
import type { Metadata, Viewport } from "next";
import "./display.css";

export const metadata: Metadata = { title: { default: "Layar Informasi", template: "%s · Layar Informasi" } };

export const viewport: Viewport = { themeColor: "#050b16" };

export default function DisplayLayout({ children }: { children: React.ReactNode }) {
  return children;
}
