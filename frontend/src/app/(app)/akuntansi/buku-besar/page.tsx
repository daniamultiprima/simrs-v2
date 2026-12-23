import type { Metadata } from "next";
import { BukuBesarPage } from "@/features/akuntansi/buku-besar-page";

export const metadata: Metadata = { title: "Buku Besar" };

export default function Page() {
  return <BukuBesarPage />;
}
