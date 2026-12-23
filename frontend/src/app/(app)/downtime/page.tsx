import type { Metadata } from "next";
import { DowntimePage } from "@/features/downtime/downtime-page";

export const metadata: Metadata = { title: "Mode Downtime" };

export default function Page() {
  return <DowntimePage />;
}
