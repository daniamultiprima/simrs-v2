import type { Metadata } from "next";
import { CetakFormulirDowntime } from "@/features/downtime/cetak-formulir";

export const metadata: Metadata = { title: "Formulir Downtime" };

/** /cetak/formulir-downtime/<pendaftaran|cppt|obat|penunjang|sensus> — formulir kertas kosong saat SIMRS tidak tersedia. */
export default async function Page({ params }: { params: Promise<{ jenis: string }> }) {
  const { jenis } = await params;
  return <CetakFormulirDowntime jenis={jenis} />;
}
