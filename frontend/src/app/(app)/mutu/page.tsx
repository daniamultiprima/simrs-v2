import type { Metadata } from "next";
import { InmPage } from "@/features/mutu/indikator-page";

export const metadata: Metadata = { title: "Indikator Mutu Nasional" };

export default function Page() {
  return <InmPage />;
}
