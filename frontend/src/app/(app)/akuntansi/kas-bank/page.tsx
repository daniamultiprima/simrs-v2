import type { Metadata } from "next";
import { KasBankPage } from "@/features/akuntansi/kasbank-page";

export const metadata: Metadata = { title: "Kas & Bank" };

export default function Page() {
  return <KasBankPage />;
}
