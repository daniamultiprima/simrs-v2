import type { Metadata } from "next";
import { KredensialPage } from "@/features/sdm/kredensial-page";

export const metadata: Metadata = { title: "Kredensial & Kewenangan Klinis" };
export default function Page() {
  return <KredensialPage />;
}
