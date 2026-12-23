import type { Metadata } from "next";
import { EstimasiBaru } from "@/features/estimasi-biaya/estimasi-baru";

export const metadata: Metadata = { title: "Estimasi Biaya Baru" };

export default function Page() {
  return <EstimasiBaru />;
}
