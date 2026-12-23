/**
 * /kiosk — Anjungan Pasien Mandiri (publik, tanpa login).
 * Disarankan dijalankan di browser mode kiosk:  chrome --kiosk --kiosk-printing http://<server>/kiosk
 */
import type { Metadata } from "next";
import { KioskScreen } from "@/features/antrean/kiosk-screen";

export const metadata: Metadata = { title: "Anjungan Antrean" };

export default function Page() {
  return <KioskScreen />;
}
