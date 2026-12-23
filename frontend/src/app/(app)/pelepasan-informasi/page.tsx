import type { Metadata } from "next";
import { PelepasanPage } from "@/features/pelindungan-data/pelepasan-page";

export const metadata: Metadata = { title: "Permintaan Data & Salinan RM" };

export default function Page() {
  return <PelepasanPage />;
}
