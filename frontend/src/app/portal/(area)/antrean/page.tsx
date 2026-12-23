import type { Metadata } from "next";
import { PortalAntrean } from "@/features/portal/portal-beranda";

export const metadata: Metadata = { title: "Antrean" };

export default function Page() {
  return <PortalAntrean />;
}
