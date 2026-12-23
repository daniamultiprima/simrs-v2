import type { Metadata } from "next";
import { BerkasRmPage } from "@/features/retensi-rm/berkas-page";

export const metadata: Metadata = { title: "Peminjaman Berkas RM" };

export default function Page() {
  return <BerkasRmPage />;
}
