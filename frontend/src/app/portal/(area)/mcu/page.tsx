import type { Metadata } from "next";
import { PortalMcu } from "@/features/portal/portal-mcu";

export const metadata: Metadata = { title: "Hasil MCU" };

export default function Page() {
  return <PortalMcu />;
}
