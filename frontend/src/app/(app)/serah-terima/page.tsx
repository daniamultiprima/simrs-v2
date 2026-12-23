import type { Metadata } from "next";
import { SerahTerimaPage } from "@/features/serah-terima/serah-terima-page";

export const metadata: Metadata = { title: "Serah Terima Dinas" };

export default function Page() {
  return <SerahTerimaPage />;
}
