import type { Metadata } from "next";
import { PersetujuanPage } from "@/features/akuntansi/jurnal-page";

export const metadata: Metadata = { title: "Persetujuan Jurnal" };

export default function Page() {
  return <PersetujuanPage />;
}
