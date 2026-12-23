import type { Metadata } from "next";
import { WorklistPage } from "@/features/rme/worklist-page";

export const metadata: Metadata = { title: "Gawat Darurat" };

export default function Page() {
  return <WorklistPage jenis="IGD" />;
}
