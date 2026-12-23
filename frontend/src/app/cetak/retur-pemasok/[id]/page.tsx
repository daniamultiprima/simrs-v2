import { CetakReturPemasok } from "@/features/logistik/cetak-retur";

/** /cetak/retur-pemasok/123 — 123 = id retur ke pemasok */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakReturPemasok id={Number(id)} />;
}
