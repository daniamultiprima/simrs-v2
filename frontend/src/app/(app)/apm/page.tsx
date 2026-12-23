import type { Metadata } from "next";
import { ApmPage } from "@/features/antrean/apm-page";

export const metadata: Metadata = { title: "Anjungan SEP Mandiri" };

export default function Page() {
  return <ApmPage />;
}
