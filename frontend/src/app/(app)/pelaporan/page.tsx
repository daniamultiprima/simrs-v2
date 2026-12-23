import type { Metadata } from "next";
import { PelaporanIndex } from "@/features/pelaporan/pelaporan-pages";

export const metadata: Metadata = { title: "Pelaporan RL" };

export default function Page() {
  return <PelaporanIndex />;
}
