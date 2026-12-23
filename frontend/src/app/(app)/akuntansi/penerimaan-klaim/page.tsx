import type { Metadata } from "next";
import { PenerimaanKlaimPage } from "@/features/akuntansi/penerimaan-klaim-page";

export const metadata: Metadata = { title: "Penerimaan Klaim BPJS" };

export default function Page() {
  return <PenerimaanKlaimPage />;
}
