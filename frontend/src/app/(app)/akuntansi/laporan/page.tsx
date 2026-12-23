import type { Metadata } from "next";
import { LaporanPage } from "@/features/akuntansi/laporan-page";

export const metadata: Metadata = { title: "Laporan Keuangan" };

export default function Page() {
  return <LaporanPage />;
}
