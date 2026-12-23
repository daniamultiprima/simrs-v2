import type { Metadata } from "next";
import { RingkasanBpjsPage } from "@/features/bpjs/pages/ringkasan-page";

export const metadata: Metadata = { title: "Bridging BPJS" };

export default function Page() {
  return <RingkasanBpjsPage />;
}
