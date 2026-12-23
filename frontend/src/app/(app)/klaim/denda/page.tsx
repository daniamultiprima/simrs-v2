import type { Metadata } from "next";
import { DendaPage } from "@/features/klaim/denda-page";

export const metadata: Metadata = { title: "BA Kelengkapan & Denda Bayar" };

export default function Page() {
  return <DendaPage />;
}
