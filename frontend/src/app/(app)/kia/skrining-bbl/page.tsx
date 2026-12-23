import type { Metadata } from "next";
import { SkriningBblPage } from "@/features/kia-neonatal/skrining-bbl-page";

export const metadata: Metadata = { title: "Skrining Bayi Baru Lahir" };

export default function Page() {
  return <SkriningBblPage />;
}
