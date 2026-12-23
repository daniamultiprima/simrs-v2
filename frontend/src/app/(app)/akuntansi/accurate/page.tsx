import type { Metadata } from "next";
import { AccuratePage } from "@/features/akuntansi/accurate-page";

export const metadata: Metadata = { title: "Integrasi Accurate" };

export default function Page() {
  return <AccuratePage />;
}
