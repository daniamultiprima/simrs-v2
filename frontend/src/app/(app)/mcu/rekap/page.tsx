import type { Metadata } from "next";
import { RekapMcuPage } from "@/features/mcu/rekap-page";

export const metadata: Metadata = { title: "Rekap MCU" };

export default function Page() {
  return <RekapMcuPage />;
}
