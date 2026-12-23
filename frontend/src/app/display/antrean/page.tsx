/**
 * /display/antrean — layar TV antrean poli / pendaftaran / kasir dengan suara panggilan (publik, tanpa login).
 * Opsi URL: lihat features/display/layar.tsx (profil, unit, tema, skala, interval, jenis=POLI|ADMISI|KASIR).
 */
import { Suspense } from "react";
import type { Metadata } from "next";
import { LayarDisplay } from "@/features/display/layar";

export const metadata: Metadata = { title: "Layar Antrean" };

export default function Page() {
  return (
    <Suspense>
      <LayarDisplay jenis="antrean" />
    </Suspense>
  );
}
