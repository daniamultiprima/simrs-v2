import type { Metadata } from "next";
import { CetakObservasi } from "@/features/dokumen/cetak-observasi";

export const metadata: Metadata = { title: "Cetak Lembar Observasi" };

/** /cetak/observasi/<kunjunganId> — grafik TTV & NEWS2 (?dari=&sampai=). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakObservasi id={Number(id)} />;
}
