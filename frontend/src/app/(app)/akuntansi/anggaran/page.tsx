import type { Metadata } from "next";
import { AnggaranPage } from "@/features/anggaran/anggaran-page";

export const metadata: Metadata = { title: "Anggaran & Realisasi" };

export default function Page() {
  return <AnggaranPage />;
}
