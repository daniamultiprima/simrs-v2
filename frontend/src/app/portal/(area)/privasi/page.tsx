import type { Metadata } from "next";
import { PortalPrivasi } from "@/features/portal/portal-privasi";

export const metadata: Metadata = { title: "Privasi & Data Saya" };

export default function Page() {
  return <PortalPrivasi />;
}
