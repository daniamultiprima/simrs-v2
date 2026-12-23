import type { Metadata } from "next";
import { CdssPage } from "@/features/cdss/cdss-page";

export const metadata: Metadata = { title: "Aturan Keamanan Obat (CDSS)" };

export default function Page() {
  return <CdssPage />;
}
