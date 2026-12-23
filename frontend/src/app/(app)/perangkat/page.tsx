import type { Metadata } from "next";
import { PerangkatPage } from "@/features/perangkat/perangkat-page";

export const metadata: Metadata = { title: "Validasi Data Perangkat" };

export default function Page() {
  return <PerangkatPage />;
}
