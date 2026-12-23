import type { Metadata } from "next";
import { PortalResepUlang } from "@/features/portal/portal-lanjutan";

export const metadata: Metadata = { title: "Resep Ulang" };

export default function Page() {
  return <PortalResepUlang />;
}
