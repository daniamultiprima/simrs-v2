import { CetakPemusnahan } from "@/features/logistik/cetak-persediaan";

/** /cetak/pemusnahan/12 — berita acara pemusnahan persediaan 12 */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakPemusnahan id={Number(id)} />;
}
