import type { Metadata } from "next";
import { MesoPage } from "@/features/farmasi-klinis/meso-page";

export const metadata: Metadata = { title: "Pelaporan ESO (MESO)" };

export default function Page() {
  return <MesoPage />;
}
