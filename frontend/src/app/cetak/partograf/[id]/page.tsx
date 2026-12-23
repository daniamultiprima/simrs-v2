import type { Metadata } from "next";
import { CetakPartograf } from "@/features/dokumen/cetak-partograf";

export const metadata: Metadata = { title: "Cetak Partograf" };

/** /cetak/partograf/<kunjunganId> — partograf WHO/APN dari catatan kebidanan. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakPartograf id={Number(id)} />;
}
