import type { Metadata } from "next";
import { JurnalPage } from "@/features/akuntansi/jurnal-page";

export const metadata: Metadata = { title: "Jurnal" };

export default function Page() {
  return <JurnalPage />;
}
