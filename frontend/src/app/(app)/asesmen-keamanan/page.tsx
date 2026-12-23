import type { Metadata } from "next";
import { AsesmenKeamananPage } from "@/features/asesmen-keamanan/asesmen-page";

export const metadata: Metadata = { title: "Asesmen Keamanan & Pentest" };

export default function Page() {
  return <AsesmenKeamananPage />;
}
