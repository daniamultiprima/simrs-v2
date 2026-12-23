import type { Metadata } from "next";
import { PpraSirsPage } from "@/features/pelaporan/ppra-sirs-page";

export const metadata: Metadata = { title: "Laporan PPRA (SIRS RL 3.19.x)" };

export default function Page() {
  return <PpraSirsPage />;
}
