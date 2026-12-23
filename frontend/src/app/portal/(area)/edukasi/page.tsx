import type { Metadata } from "next";
import { PortalEdukasi } from "@/features/portal/portal-lanjutan";

export const metadata: Metadata = { title: "Edukasi Kesehatan" };

export default function Page() {
  return <PortalEdukasi />;
}
