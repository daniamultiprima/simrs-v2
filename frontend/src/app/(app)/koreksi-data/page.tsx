import type { Metadata } from "next";
import { KoreksiPage } from "@/features/koreksi/koreksi-page";

export const metadata: Metadata = { title: "Koreksi data" };

export default function Page() {
  return <KoreksiPage />;
}
