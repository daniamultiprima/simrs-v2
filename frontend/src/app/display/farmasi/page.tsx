/**
 * /display/farmasi — status resep per nomor antrean: sedang disiapkan / siap diambil (publik, tanpa login).
 * Opsi URL: lihat features/display/layar.tsx (profil, unit, tema, skala, interval).
 */
import { Suspense } from "react";
import type { Metadata } from "next";
import { LayarDisplay } from "@/features/display/layar";

export const metadata: Metadata = { title: "Antrean Farmasi" };

export default function Page() {
  return (
    <Suspense>
      <LayarDisplay jenis="farmasi" />
    </Suspense>
  );
}
