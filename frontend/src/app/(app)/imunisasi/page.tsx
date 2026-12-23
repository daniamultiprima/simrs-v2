import type { Metadata } from "next";
import { ImunisasiPage } from "@/features/imunisasi/imunisasi-page";

export const metadata: Metadata = { title: "Imunisasi" };

export default function Page() {
  return <ImunisasiPage />;
}
