/**
 * /display/jadwal-dokter — jadwal praktik hari ini (status realtime, sisa kuota) / sepekan (publik, tanpa login).
 * Opsi URL: lihat features/display/layar.tsx (profil, unit, tema, skala, interval, rentang=hari|minggu).
 */
import { Suspense } from "react";
import type { Metadata } from "next";
import { LayarDisplay } from "@/features/display/layar";

export const metadata: Metadata = { title: "Jadwal Dokter" };

export default function Page() {
  return (
    <Suspense>
      <LayarDisplay jenis="jadwal-dokter" />
    </Suspense>
  );
}
