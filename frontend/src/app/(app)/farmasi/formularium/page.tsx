import type { Metadata } from "next";
import { FormulariumPage } from "@/features/farmasi-klinis/formularium-page";

export const metadata: Metadata = { title: "Formularium & Keselamatan Obat" };

export default function Page() {
  return <FormulariumPage />;
}
