import type { Metadata } from "next";
import { LabelSpesimenPrint } from "@/features/dokumen/cetak-label";

export const metadata: Metadata = { title: "Cetak Label Spesimen" };

/** /cetak/label-spesimen/<orderId> — label tabung spesimen lab 50×25 mm (?salinan=1..5). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <LabelSpesimenPrint id={Number(id)} />;
}
