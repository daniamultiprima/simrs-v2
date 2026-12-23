import type { Metadata } from "next";
import { PenerimaanPage } from "@/features/logistik/penerimaan-page";

export const metadata: Metadata = { title: "Penerimaan Barang" };
export default function Page() {
  return <PenerimaanPage />;
}
