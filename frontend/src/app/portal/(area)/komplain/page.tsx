import type { Metadata } from "next";
import { PortalKomplain } from "@/features/portal/portal-lanjutan";

export const metadata: Metadata = { title: "Pengaduan" };

export default function Page() {
  return <PortalKomplain />;
}
