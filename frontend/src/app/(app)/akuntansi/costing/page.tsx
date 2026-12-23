import type { Metadata } from "next";
import { CostingPage } from "@/features/costing/costing-page";

export const metadata: Metadata = { title: "Biaya per Pasien" };

export default function Page() {
  return <CostingPage />;
}
