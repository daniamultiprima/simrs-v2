import type { Metadata } from "next";
import { PortalSuratList } from "@/features/portal/portal-records";

export const metadata: Metadata = { title: "Surat" };

export default function Page() {
  return <PortalSuratList />;
}
