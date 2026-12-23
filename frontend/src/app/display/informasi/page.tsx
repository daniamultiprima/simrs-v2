/**
 * /display/informasi — slide bergilir pengumuman, tarif, edukasi, jam kunjung, video (publik, tanpa login).
 * Opsi URL: lihat features/display/layar.tsx (profil, unit, tema, skala, interval).
 */
import { Suspense } from "react";
import type { Metadata } from "next";
import { LayarDisplay } from "@/features/display/layar";

export const metadata: Metadata = { title: "Informasi & Pengumuman" };

export default function Page() {
  return (
    <Suspense>
      <LayarDisplay jenis="informasi" />
    </Suspense>
  );
}
