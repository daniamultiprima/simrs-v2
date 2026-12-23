import { CetakPenerimaanBarang } from "@/features/logistik/cetak-penerimaan";

/** /cetak/penerimaan-barang/123 — 123 = id penerimaan barang logistik */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakPenerimaanBarang id={Number(id)} />;
}
