import type { Metadata } from "next";
import { PortalHasilList } from "@/features/portal/portal-records";

export const metadata: Metadata = { title: "Hasil Pemeriksaan" };

export default function Page() {
  return <PortalHasilList />;
}
