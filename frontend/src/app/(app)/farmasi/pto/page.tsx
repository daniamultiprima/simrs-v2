import type { Metadata } from "next";
import { PtoPage } from "@/features/farmasi-klinis/pto-page";

export const metadata: Metadata = { title: "PTO & Visite Apoteker" };

export default function Page() {
  return <PtoPage />;
}
