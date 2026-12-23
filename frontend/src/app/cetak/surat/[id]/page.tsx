import { CetakSurat } from "@/features/surat/cetak-surat";

/** /cetak/surat/123 — 123 = id surat */
export default async function Page({ params }: PageProps<"/cetak/surat/[id]">) {
  const { id } = await params;
  return <CetakSurat id={Number(id)} />;
}
