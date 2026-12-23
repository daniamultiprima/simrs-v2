import type { Metadata } from "next";
import { JadwalPage } from "@/features/sdm/jadwal-page";

export const metadata: Metadata = { title: "Jadwal Dinas" };
export default function Page() {
  return <JadwalPage />;
}
