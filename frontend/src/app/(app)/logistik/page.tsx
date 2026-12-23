import type { Metadata } from "next";
import { LogistikDashboardPage } from "@/features/logistik/dashboard-page";

export const metadata: Metadata = { title: "Ringkasan Logistik" };
export default function Page() {
  return <LogistikDashboardPage />;
}
