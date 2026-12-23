import type { Metadata } from "next";
import { PersetujuanPage } from "@/features/persetujuan/persetujuan-page";

export const metadata: Metadata = { title: "Persetujuan Transaksi" };

export default function Page() {
  return <PersetujuanPage />;
}
