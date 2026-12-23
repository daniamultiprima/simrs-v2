import type { Metadata } from "next";
import { PasienListPage } from "@/features/pasien/pasien-list-page";

export const metadata: Metadata = { title: "Data Pasien" };

export default function Page() {
  return <PasienListPage />;
}
