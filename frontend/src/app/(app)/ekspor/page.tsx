import type { Metadata } from "next";
import { EksporPage } from "@/features/ekspor/ekspor-page";

export const metadata: Metadata = { title: "Pusat Ekspor Data" };

export default function Page() {
  return <EksporPage />;
}
