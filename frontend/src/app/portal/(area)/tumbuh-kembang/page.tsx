import type { Metadata } from "next";
import { PortalTumbuhKembang } from "@/features/tumbuh-kembang/portal-tumbuh-kembang";

export const metadata: Metadata = { title: "Tumbuh Kembang Anak" };

export default function Page() {
  return <PortalTumbuhKembang />;
}
