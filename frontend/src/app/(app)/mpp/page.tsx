import type { Metadata } from "next";
import { MppPage } from "@/features/mpp/mpp-page";

export const metadata: Metadata = { title: "Manajer Pelayanan Pasien" };

export default function Page() {
  return <MppPage />;
}
