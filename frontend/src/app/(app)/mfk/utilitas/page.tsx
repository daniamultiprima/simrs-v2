import type { Metadata } from "next";
import { UtilitasPage } from "@/features/mfk/utilitas-page";

export const metadata: Metadata = { title: "Utilitas & Inspeksi" };

export default function Page() {
  return <UtilitasPage />;
}
