import type { Metadata } from "next";
import { WorklistPage } from "@/features/rme/worklist-page";

export const metadata: Metadata = { title: "Rawat Jalan" };

export default function Page() {
  return <WorklistPage jenis="RJ" />;
}
