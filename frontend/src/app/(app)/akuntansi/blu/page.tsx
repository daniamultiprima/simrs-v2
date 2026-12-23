import type { Metadata } from "next";
import { BluPage } from "@/features/blu/blu-page";

export const metadata: Metadata = { title: "Laporan SAP (BLU/BLUD)" };

export default function Page() {
  return <BluPage />;
}
