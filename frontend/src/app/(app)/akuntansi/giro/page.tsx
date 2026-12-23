import type { Metadata } from "next";
import { GiroPage } from "@/features/akuntansi/giro-page";

export const metadata: Metadata = { title: "Giro & Cek" };

export default function Page() {
  return <GiroPage />;
}
