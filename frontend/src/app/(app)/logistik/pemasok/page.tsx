import type { Metadata } from "next";
import { PemasokPage } from "@/features/logistik/pemasok-page";

export const metadata: Metadata = { title: "Pemasok & Barang Umum" };
export default function Page() {
  return <PemasokPage />;
}
