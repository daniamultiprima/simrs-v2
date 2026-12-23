import type { Metadata } from "next";
import { PrognasPage } from "@/features/prognas/prognas-page";

export const metadata: Metadata = { title: "Laporan PROGNAS" };

export default function Page() {
  return <PrognasPage />;
}
