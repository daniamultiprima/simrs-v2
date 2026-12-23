import type { Metadata } from "next";
import { HemodialisaPage } from "@/features/hemodialisa/hd-page";

export const metadata: Metadata = { title: "Hemodialisis" };

export default function Page() {
  return <HemodialisaPage />;
}
