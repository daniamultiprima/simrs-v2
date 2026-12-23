import type { Metadata } from "next";
import { AlatPage } from "@/features/alat/alat-page";

export const metadata: Metadata = { title: "Inventaris & Kalibrasi Alat" };
export default function Page() {
  return <AlatPage />;
}
