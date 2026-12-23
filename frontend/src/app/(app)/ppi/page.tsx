import type { Metadata } from "next";
import { PpiPage } from "@/features/ppi/ppi-page";

export const metadata: Metadata = { title: "PPI" };

export default function Page() {
  return <PpiPage />;
}
