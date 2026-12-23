import type { Metadata } from "next";
import { PegawaiListPage } from "@/features/sdm/pegawai-list-page";

export const metadata: Metadata = { title: "Data Pegawai" };
export default function Page() {
  return <PegawaiListPage />;
}
