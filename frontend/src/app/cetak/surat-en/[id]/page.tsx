import type { Metadata } from "next";
import { SuratEnPrint } from "@/features/cetak-inggris/surat-en";

export const metadata: Metadata = { title: "Medical Certificate (English)" };

/** /cetak/surat-en/123 — 123 = id surat (jenis KET_SEHAT). Surat keterangan sehat berbahasa Inggris. */
export default async function Page({ params }: PageProps<"/cetak/surat-en/[id]">) {
  const { id } = await params;
  return <SuratEnPrint id={Number(id)} />;
}
