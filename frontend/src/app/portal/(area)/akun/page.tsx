import type { Metadata } from "next";
import { PortalAkun } from "@/features/portal/portal-akun";

export const metadata: Metadata = { title: "Akun" };

export default function Page() {
  return <PortalAkun />;
}
