import type { Metadata } from "next";
import { LpkPage } from "@/features/bpjs/pages/prb-lpk-monitoring";

export const metadata: Metadata = { title: "LPK" };

export default function Page() {
  return <LpkPage />;
}
