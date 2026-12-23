import type { Metadata } from "next";
import { PersetujuanPage } from "@/features/logistik/persetujuan-page";

export const metadata: Metadata = { title: "Persetujuan Logistik" };
export default function Page() {
  return <PersetujuanPage />;
}
