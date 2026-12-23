import type { Metadata } from "next";
import { PortalBeranda } from "@/features/portal/portal-beranda";

export const metadata: Metadata = { title: "Beranda" };

export default function Page() {
  return <PortalBeranda />;
}
