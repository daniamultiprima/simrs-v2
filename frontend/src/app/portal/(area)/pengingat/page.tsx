import type { Metadata } from "next";
import { PortalPengingat } from "@/features/portal/portal-lanjutan";

export const metadata: Metadata = { title: "Pengingat Obat" };

export default function Page() {
  return <PortalPengingat />;
}
