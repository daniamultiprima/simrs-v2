import { CetakKwitansi } from "@/features/billing/cetak-kwitansi";

/** /cetak/kwitansi/123 — 123 = id pembayaran */
export default async function Page({ params }: PageProps<"/cetak/kwitansi/[id]">) {
  const { id } = await params;
  return <CetakKwitansi id={Number(id)} />;
}
