import type { Metadata } from "next";
import { AsetPage } from "@/features/akuntansi/aset-page";

export const metadata: Metadata = { title: "Aset Tetap" };

export default function Page() {
  return <AsetPage />;
}
