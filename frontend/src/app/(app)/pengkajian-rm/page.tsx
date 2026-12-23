import type { Metadata } from "next";
import { PengkajianRmPage } from "@/features/pengkajian-rm/pengkajian-page";

export const metadata: Metadata = { title: "Pengkajian Rekam Medis" };

export default function Page() {
  return <PengkajianRmPage />;
}
