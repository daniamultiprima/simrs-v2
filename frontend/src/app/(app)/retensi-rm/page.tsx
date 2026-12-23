import type { Metadata } from "next";
import { RetensiRmPage } from "@/features/retensi-rm/retensi-page";

export const metadata: Metadata = { title: "Retensi & Pemusnahan RM" };

export default function Page() {
  return <RetensiRmPage />;
}
