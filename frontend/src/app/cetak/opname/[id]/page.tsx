import { CetakOpname } from "@/features/logistik/cetak-persediaan";

/** /cetak/opname/12 — berita acara stock opname sesi 12 */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakOpname id={Number(id)} />;
}
