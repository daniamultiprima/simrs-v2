import type { Metadata } from "next";
import { GrupRsPengaturanPage } from "@/features/grup-rs/pengaturan-page";

export const metadata: Metadata = { title: "Pengaturan Grup RS" };

export default function Page() {
  return <GrupRsPengaturanPage />;
}
