import type { Metadata } from "next";
import { PortalKeluarga } from "@/features/portal/portal-lanjutan";

export const metadata: Metadata = { title: "Akses Keluarga" };

export default function Page() {
  return <PortalKeluarga />;
}
