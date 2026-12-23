import type { Metadata } from "next";
import { StokPage } from "@/features/farmasi/stok-page";

export const metadata: Metadata = { title: "Stok Obat" };

export default function Page() {
  return <StokPage />;
}
