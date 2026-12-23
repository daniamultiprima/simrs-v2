import type { Metadata } from "next";
import { InaprocPage } from "@/features/pengadaan-pemerintah/inaproc-page";

export const metadata: Metadata = { title: "Impor e-Katalog / INAPROC" };

export default function Page() {
  return <InaprocPage />;
}
