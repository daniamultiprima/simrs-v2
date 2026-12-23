import type { Metadata } from "next";
import { PresensiPage } from "@/features/sdm/presensi-page";

export const metadata: Metadata = { title: "Presensi" };
export default function Page() {
  return <PresensiPage />;
}
