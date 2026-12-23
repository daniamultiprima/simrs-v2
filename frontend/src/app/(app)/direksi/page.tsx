import type { Metadata } from "next";
import { DireksiPage } from "@/features/bi/direksi-page";

export const metadata: Metadata = { title: "Dashboard Direksi" };

export default function Page() {
  return <DireksiPage />;
}
