import type { Metadata } from "next";
import { LaporanIndex } from "@/features/laporan/laporan-index";

export const metadata: Metadata = { title: "Laporan" };

export default function Page() {
  return <LaporanIndex />;
}
