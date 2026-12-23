import type { Metadata } from "next";
import { PerbaikanPage } from "@/features/alat/perbaikan-page";

export const metadata: Metadata = { title: "Perbaikan Alat" };
export default function Page() {
  return <PerbaikanPage />;
}
