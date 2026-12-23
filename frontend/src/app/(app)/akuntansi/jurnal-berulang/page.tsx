import type { Metadata } from "next";
import { JurnalBerulangPage } from "@/features/akuntansi/jurnal-berulang-page";

export const metadata: Metadata = { title: "Jurnal Berulang" };

export default function Page() {
  return <JurnalBerulangPage />;
}
