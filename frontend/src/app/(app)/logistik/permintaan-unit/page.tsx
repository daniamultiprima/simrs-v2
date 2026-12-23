import type { Metadata } from "next";
import { PermintaanUnitListPage } from "@/features/logistik/permintaan-unit-page";

export const metadata: Metadata = { title: "Permintaan Barang Unit" };
export default function Page() {
  return <PermintaanUnitListPage />;
}
