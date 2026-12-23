import type { Metadata } from "next";
import { ManajemenBedPage } from "@/features/manajemen-bed/manajemen-bed-page";

export const metadata: Metadata = { title: "Manajemen Bed" };

export default function Page() {
  return <ManajemenBedPage />;
}
