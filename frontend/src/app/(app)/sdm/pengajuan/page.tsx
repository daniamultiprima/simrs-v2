import type { Metadata } from "next";
import { PengajuanPage } from "@/features/sdm/pengajuan-page";

export const metadata: Metadata = { title: "Cuti, Lembur & Tukar Dinas" };
export default function Page() {
  return <PengajuanPage />;
}
