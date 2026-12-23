import type { Metadata } from "next";
import { ConsentPage } from "@/features/consent/consent-page";

export const metadata: Metadata = { title: "Persetujuan Umum & Tindakan" };

export default function Page() {
  return <ConsentPage />;
}
