/**
 * /display/kamar — ketersediaan tempat tidur per ruang & kelas (angka SIRANAP) (publik, tanpa login).
 * Opsi URL: lihat features/display/layar.tsx (profil, unit, tema, skala, interval).
 */
import { Suspense } from "react";
import type { Metadata } from "next";
import { LayarDisplay } from "@/features/display/layar";

export const metadata: Metadata = { title: "Ketersediaan Kamar" };

export default function Page() {
  return (
    <Suspense>
      <LayarDisplay jenis="kamar" />
    </Suspense>
  );
}
