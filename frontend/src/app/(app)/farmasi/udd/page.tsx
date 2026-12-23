import type { Metadata } from "next";
import { UddPage } from "@/features/farmasi-klinis/udd-page";

export const metadata: Metadata = { title: "Unit Dose (UDD)" };

export default function Page() {
  return <UddPage />;
}
