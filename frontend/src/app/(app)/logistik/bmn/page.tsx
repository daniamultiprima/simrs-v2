import type { Metadata } from "next";
import { BmnPage } from "@/features/pengadaan-pemerintah/bmn-page";

export const metadata: Metadata = { title: "BMN (SAKTI / SIMAK-BMN)" };

export default function Page() {
  return <BmnPage />;
}
