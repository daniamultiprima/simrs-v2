import type { Metadata } from "next";
import { JenazahPage } from "@/features/jenazah/jenazah-page";

export const metadata: Metadata = { title: "Pemulasaraan Jenazah" };

export default function Page() {
  return <JenazahPage />;
}
