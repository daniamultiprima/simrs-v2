import type { Metadata } from "next";
import { EstimasiPage } from "@/features/estimasi-biaya/estimasi-page";

export const metadata: Metadata = { title: "Estimasi Biaya" };

export default function Page() {
  return <EstimasiPage />;
}
