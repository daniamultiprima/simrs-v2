import type { Metadata } from "next";
import { SmpkPage } from "@/features/smpk/smpk-page";

export const metadata: Metadata = { title: "Sertifikat Medis Penyebab Kematian" };

export default function Page() {
  return <SmpkPage />;
}
