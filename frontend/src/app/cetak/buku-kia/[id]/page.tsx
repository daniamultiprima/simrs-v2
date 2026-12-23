import type { Metadata } from "next";
import { CetakBukuKia } from "@/features/kia-maternal/cetak-buku-kia";

export const metadata: Metadata = { title: "Cetak Buku KIA" };

/** /cetak/buku-kia/<kehamilanId> — lembar pemeriksaan ibu hamil (ANC 10T) & nifas gaya Buku KIA. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakBukuKia id={Number(id)} />;
}
