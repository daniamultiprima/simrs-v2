import type { Metadata } from "next";
import { MfkDashboard } from "@/features/mfk/dashboard-page";

export const metadata: Metadata = { title: "Dashboard MFK" };

export default function Page() {
  return <MfkDashboard />;
}
