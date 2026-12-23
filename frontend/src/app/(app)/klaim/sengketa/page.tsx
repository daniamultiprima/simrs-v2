import type { Metadata } from "next";
import { SengketaPage } from "@/features/klaim/sengketa-page";

export const metadata: Metadata = { title: "Pending & Dispute Klaim" };

export default function Page() {
  return <SengketaPage />;
}
