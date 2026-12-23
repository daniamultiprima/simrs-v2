import type { Metadata } from "next";
import { PesertaPage } from "@/features/bpjs/pages/peserta-page";

export const metadata: Metadata = { title: "Kepesertaan BPJS" };

export default function Page() {
  return <PesertaPage />;
}
