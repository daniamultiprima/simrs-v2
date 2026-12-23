import type { Metadata } from "next";
import { PdpPage } from "@/features/pelindungan-data/pdp-page";

export const metadata: Metadata = { title: "Pelindungan Data Pribadi" };

export default function Page() {
  return <PdpPage />;
}
