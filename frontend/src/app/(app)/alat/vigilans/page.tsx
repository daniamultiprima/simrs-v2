import type { Metadata } from "next";
import { VigilansPage } from "@/features/vigilans-alkes/vigilans-page";

export const metadata: Metadata = { title: "Vigilans Alkes (KTD)" };

export default function Page() {
  return <VigilansPage />;
}
