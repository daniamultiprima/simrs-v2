import type { Metadata } from "next";
import { PortalKebijakanPublik } from "@/features/portal/portal-privasi";

export const metadata: Metadata = { title: "Kebijakan Privasi" };

export default function Page() {
  return <PortalKebijakanPublik />;
}
