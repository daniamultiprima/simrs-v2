import type { Metadata } from "next";
import { PaketPage } from "@/features/paket/paket-page";

export const metadata: Metadata = { title: "Paket Layanan" };

export default function Page() {
  return <PaketPage />;
}
