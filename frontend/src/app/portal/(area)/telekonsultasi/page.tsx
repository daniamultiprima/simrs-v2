import type { Metadata } from "next";
import { PortalTelekonsultasi } from "@/features/portal/portal-telekonsultasi";

export const metadata: Metadata = { title: "Telekonsultasi" };

export default function Page() {
  return <PortalTelekonsultasi />;
}
