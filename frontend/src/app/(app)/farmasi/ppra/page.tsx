import type { Metadata } from "next";
import { PpraPage } from "@/features/farmasi-klinis/ppra-page";

export const metadata: Metadata = { title: "PPRA (Antibiotik)" };

export default function Page() {
  return <PpraPage />;
}
