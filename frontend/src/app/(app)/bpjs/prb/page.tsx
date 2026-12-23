import type { Metadata } from "next";
import { PrbPage } from "@/features/bpjs/pages/prb-lpk-monitoring";

export const metadata: Metadata = { title: "PRB" };

export default function Page() {
  return <PrbPage />;
}
