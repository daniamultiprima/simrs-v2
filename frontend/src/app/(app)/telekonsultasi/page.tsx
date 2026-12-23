import type { Metadata } from "next";
import { TelekonsultasiPage } from "@/features/telekonsultasi/telekonsultasi-page";

export const metadata: Metadata = { title: "Telekonsultasi" };

export default function Page() {
  return <TelekonsultasiPage />;
}
