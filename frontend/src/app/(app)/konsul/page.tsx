import type { Metadata } from "next";
import { KonsulPage } from "@/features/konsul/konsul-page";

export const metadata: Metadata = { title: "Kotak konsultasi" };

export default function Page() {
  return <KonsulPage />;
}
