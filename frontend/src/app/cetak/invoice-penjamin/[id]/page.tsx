import { CetakInvoice } from "@/features/kontrak/cetak-invoice";

/** /cetak/invoice-penjamin/12 — 12 = id invoice penjamin */
export default async function Page({ params }: PageProps<"/cetak/invoice-penjamin/[id]">) {
  const { id } = await params;
  return <CetakInvoice id={Number(id)} />;
}
