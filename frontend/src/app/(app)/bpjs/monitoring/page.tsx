import type { Metadata } from "next";
import { MonitoringPage } from "@/features/bpjs/pages/prb-lpk-monitoring";

export const metadata: Metadata = { title: "Monitoring VClaim" };

export default function Page() {
  return <MonitoringPage />;
}
