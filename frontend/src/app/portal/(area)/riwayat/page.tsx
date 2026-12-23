import type { Metadata } from "next";
import { PortalRiwayat } from "@/features/portal/portal-records";

export const metadata: Metadata = { title: "Riwayat" };

export default function Page() {
  return <PortalRiwayat />;
}
