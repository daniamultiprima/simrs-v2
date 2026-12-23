import type { Metadata } from "next";
import { EmarPage } from "@/features/emar/emar-page";

export const metadata: Metadata = { title: "Pemberian obat (eMAR)" };

export default function Page() {
  return <EmarPage />;
}
