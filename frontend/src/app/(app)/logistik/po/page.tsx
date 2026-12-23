import type { Metadata } from "next";
import { PoListPage } from "@/features/logistik/po-page";

export const metadata: Metadata = { title: "Pesanan Pembelian (PO)" };
export default function Page() {
  return <PoListPage />;
}
