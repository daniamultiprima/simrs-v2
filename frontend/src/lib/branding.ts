/**
 * Konversi pengaturan branding → CSS variable.
 * File ini dipakai di SERVER (layout awal) dan CLIENT (ubah branding live),
 * jadi sengaja tidak diberi "use client".
 */
import type { Branding } from "./types";

const RADIUS: Record<Branding["radius"], string> = { kecil: "0.5rem", sedang: "0.75rem", besar: "1rem" };

/** Nama CSS variable font (didefinisikan oleh next/font di app/layout.tsx). */
export const FONT_VARS: Record<Branding["font"], string> = {
  "Plus Jakarta Sans": "--font-jakarta",
  Inter: "--font-inter",
  Poppins: "--font-poppins",
  Nunito: "--font-nunito",
  Manrope: "--font-manrope",
};

/** Validasi hex agar nilai aneh dari DB tidak merusak CSS. */
const safeHex = (v: string, fallback: string) => (/^#[0-9a-fA-F]{6}$/.test(v) ? v : fallback);

/** Branding → objek { "--brand": "#0E7C86", ... } */
export function brandingVars(b: Branding): Record<string, string> {
  return {
    "--brand": safeHex(b.warna_utama, "#0E7C86"),
    "--accent": safeHex(b.warna_aksen, "#F59E0B"),
    "--radius": RADIUS[b.radius] ?? RADIUS.sedang,
    "--font-app": `var(${FONT_VARS[b.font] ?? FONT_VARS["Plus Jakarta Sans"]})`,
  };
}
