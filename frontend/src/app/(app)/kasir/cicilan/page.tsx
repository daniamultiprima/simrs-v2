import type { Metadata } from "next";
import { CicilanPage } from "@/features/cicilan/cicilan-page";

export const metadata: Metadata = { title: "Cicilan Piutang Pasien" };

export default function Page() {
  return <CicilanPage />;
}
