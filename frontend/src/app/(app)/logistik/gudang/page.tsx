import type { Metadata } from "next";
import { GudangPage } from "@/features/logistik/gudang-page";

export const metadata: Metadata = { title: "Gudang & Stok" };
export default function Page() {
  return <GudangPage />;
}
