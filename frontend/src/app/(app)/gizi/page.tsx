import type { Metadata } from "next";
import { GiziPage } from "@/features/gizi/gizi-page";

export const metadata: Metadata = { title: "Pelayanan Gizi" };

export default function Page() {
  return <GiziPage />;
}
