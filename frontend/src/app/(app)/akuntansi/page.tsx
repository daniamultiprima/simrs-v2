import type { Metadata } from "next";
import { RingkasanPage } from "@/features/akuntansi/ringkasan-page";

export const metadata: Metadata = { title: "Ringkasan Keuangan" };

export default function Page() {
  return <RingkasanPage />;
}
