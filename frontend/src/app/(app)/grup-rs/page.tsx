import type { Metadata } from "next";
import { GrupRsDashboardPage } from "@/features/grup-rs/dashboard-page";

export const metadata: Metadata = { title: "Dashboard Grup RS" };

export default function Page() {
  return <GrupRsDashboardPage />;
}
