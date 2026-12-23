import type { Metadata } from "next";
import { CssdPage } from "@/features/cssd/cssd-page";

export const metadata: Metadata = { title: "CSSD — Sterilisasi Sentral" };

export default function Page() {
  return <CssdPage />;
}
