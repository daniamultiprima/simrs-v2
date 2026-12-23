import type { Metadata } from "next";
import { KompetensiPage } from "@/features/rujukan/kompetensi-page";

export const metadata: Metadata = { title: "Kompetensi Layanan RS" };

export default function Page() {
  return <KompetensiPage />;
}
