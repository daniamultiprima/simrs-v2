import type { Metadata } from "next";
import { PengaturanKlaimPage } from "@/features/klaim/pengaturan-page";

export const metadata: Metadata = { title: "Pengaturan Klaim JKN" };

export default function Page() {
  return <PengaturanKlaimPage />;
}
