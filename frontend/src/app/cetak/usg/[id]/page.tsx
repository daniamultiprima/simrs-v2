import type { Metadata } from "next";
import { CetakUsg } from "@/features/usg/cetak-usg";

export const metadata: Metadata = { title: "Cetak Laporan USG" };

/** /cetak/usg/<usgId> — Laporan Hasil USG (registri dokumen: config/dokumen/34-usg.js). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakUsg id={Number(id)} />;
}
