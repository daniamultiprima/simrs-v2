import type { Metadata } from "next";
import { VisitePage } from "@/features/visite/visite-page";

export const metadata: Metadata = { title: "Visite & kehadiran dokter" };

export default function Page() {
  return <VisitePage />;
}
