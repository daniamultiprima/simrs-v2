/**
 * /display/igd — jumlah pasien IGD per level triase & kepadatan (tanpa nama) (publik, tanpa login).
 * Opsi URL: lihat features/display/layar.tsx (profil, unit, tema, skala, interval).
 */
import { Suspense } from "react";
import type { Metadata } from "next";
import { LayarDisplay } from "@/features/display/layar";

export const metadata: Metadata = { title: "Status IGD" };

export default function Page() {
  return (
    <Suspense>
      <LayarDisplay jenis="igd" />
    </Suspense>
  );
}
