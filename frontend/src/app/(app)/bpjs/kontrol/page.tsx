import type { Metadata } from "next";
import { KontrolPage } from "@/features/bpjs/pages/kontrol-page";

export const metadata: Metadata = { title: "Rencana Kontrol & SPRI" };

export default function Page() {
  return <KontrolPage />;
}
