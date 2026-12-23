import type { Metadata } from "next";
import { PortalImunisasi } from "@/features/portal/portal-imunisasi";

export const metadata: Metadata = { title: "Imunisasi Anak" };

export default function Page() {
  return <PortalImunisasi />;
}
