import type { Metadata } from "next";
import { PengembanganPage } from "@/features/sdm/pengembangan-page";

export const metadata: Metadata = { title: "Diklat & Penilaian Kinerja" };
export default function Page() {
  return <PengembanganPage />;
}
