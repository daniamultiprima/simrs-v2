import { CetakRincian } from "@/features/billing/cetak-rincian";

/** /cetak/rincian-tagihan/123 — 123 = id tagihan */
export default async function Page({ params }: PageProps<"/cetak/rincian-tagihan/[id]">) {
  const { id } = await params;
  return <CetakRincian id={Number(id)} />;
}
