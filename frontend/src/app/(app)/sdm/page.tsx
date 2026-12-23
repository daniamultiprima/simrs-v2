import type { Metadata } from "next";
import { SdmDashboardPage } from "@/features/sdm/dashboard-page";

export const metadata: Metadata = { title: "Dashboard SDM" };
export default function Page() {
  return <SdmDashboardPage />;
}
