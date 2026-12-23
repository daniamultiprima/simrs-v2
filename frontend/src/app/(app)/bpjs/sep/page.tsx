import type { Metadata } from "next";
import { SepPage } from "@/features/bpjs/pages/sep-page";

export const metadata: Metadata = { title: "SEP" };

export default function Page() {
  return <SepPage />;
}
