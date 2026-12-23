import type { Metadata } from "next";
import { KasKecilPage } from "@/features/akuntansi/kas-kecil-page";

export const metadata: Metadata = { title: "Kas Kecil" };

export default function Page() {
  return <KasKecilPage />;
}
