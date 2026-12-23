import type { Metadata } from "next";
import { KepuasanPage } from "@/features/kepuasan/kepuasan-page";

export const metadata: Metadata = { title: "Survei Kepuasan & Pengaduan" };

export default function Page() {
  return <KepuasanPage />;
}
