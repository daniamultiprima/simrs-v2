import type { Metadata } from "next";
import { JaspelPage } from "@/features/jaspel/jaspel-page";

export const metadata: Metadata = { title: "Jasa Pelayanan (Remunerasi)" };
export default function Page() {
  return <JaspelPage />;
}
