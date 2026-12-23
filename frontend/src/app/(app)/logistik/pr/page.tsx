import type { Metadata } from "next";
import { PrListPage } from "@/features/logistik/pr-page";

export const metadata: Metadata = { title: "Permintaan Pembelian" };
export default function Page() {
  return <PrListPage />;
}
