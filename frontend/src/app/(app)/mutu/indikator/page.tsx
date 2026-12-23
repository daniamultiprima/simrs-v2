import type { Metadata } from "next";
import { IndikatorRsPage } from "@/features/mutu/indikator-page";

export const metadata: Metadata = { title: "Indikator Mutu RS & Unit" };

export default function Page() {
  return <IndikatorRsPage />;
}
