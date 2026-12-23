import type { Metadata } from "next";
import { TutupBukuPage } from "@/features/akuntansi/tutup-buku-page";

export const metadata: Metadata = { title: "Tutup Buku" };

export default function Page() {
  return <TutupBukuPage />;
}
