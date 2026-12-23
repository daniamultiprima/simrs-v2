import type { Metadata } from "next";
import { PajakPage } from "@/features/pajak/pajak-page";

export const metadata: Metadata = { title: "Pajak & e-Bupot" };

export default function Page() {
  return <PajakPage />;
}
