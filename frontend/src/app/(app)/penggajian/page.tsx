import type { Metadata } from "next";
import { PeriodeListPage } from "@/features/penggajian/periode-list-page";

export const metadata: Metadata = { title: "Penggajian" };
export default function Page() {
  return <PeriodeListPage />;
}
