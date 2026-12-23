import type { Metadata } from "next";
import { UnitCostPage } from "@/features/akuntansi/unit-cost-page";

export const metadata: Metadata = { title: "Unit Cost" };

export default function Page() {
  return <UnitCostPage />;
}
