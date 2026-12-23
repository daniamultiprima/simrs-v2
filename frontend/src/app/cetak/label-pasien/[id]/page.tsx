import type { Metadata } from "next";
import { LabelPasienPrint } from "@/features/dokumen/cetak-label";

export const metadata: Metadata = { title: "Cetak Label Pasien" };

/** /cetak/label-pasien/<pasienId> — stiker identitas pasien (?ukuran=a4&jumlah=30). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <LabelPasienPrint id={Number(id)} />;
}
