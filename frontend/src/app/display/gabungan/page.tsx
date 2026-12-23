/**
 * /display/gabungan — beberapa panel dalam satu TV, mis. ?panel=antrean,kamar,jadwal (publik, tanpa login).
 * Opsi URL: lihat features/display/layar.tsx (profil, unit, tema, skala, interval, panel=antrean,farmasi,jadwal,kamar,informasi,igd).
 */
import { Suspense } from "react";
import type { Metadata } from "next";
import { LayarDisplay } from "@/features/display/layar";

export const metadata: Metadata = { title: "Layar Gabungan" };

export default function Page() {
  return (
    <Suspense>
      <LayarDisplay jenis="gabungan" />
    </Suspense>
  );
}
