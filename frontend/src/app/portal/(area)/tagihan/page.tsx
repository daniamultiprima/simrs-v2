import type { Metadata } from "next";
import { PortalTagihanList } from "@/features/portal/portal-records";

export const metadata: Metadata = { title: "Tagihan" };

export default function Page() {
  return <PortalTagihanList />;
}
