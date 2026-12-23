import type { Metadata } from "next";
import { FarmasiWorklistPage } from "@/features/farmasi/worklist-page";

export const metadata: Metadata = { title: "Farmasi" };

export default function Page() {
  return <FarmasiWorklistPage />;
}
