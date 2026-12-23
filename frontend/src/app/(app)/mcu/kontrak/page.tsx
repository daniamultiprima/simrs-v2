import type { Metadata } from "next";
import { KontrakMcuPage } from "@/features/mcu/kontrak-page";

export const metadata: Metadata = { title: "Kontrak MCU" };

export default function Page() {
  return <KontrakMcuPage />;
}
