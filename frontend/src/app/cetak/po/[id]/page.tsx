import { CetakPo } from "@/features/logistik/cetak-po";

/** /cetak/po/12 — cetak purchase order. */
export default async function Page({ params }: PageProps<"/cetak/po/[id]">) {
  const { id } = await params;
  return <CetakPo id={Number(id)} />;
}
