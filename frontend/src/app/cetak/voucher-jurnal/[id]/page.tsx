import { CetakVoucherJurnal } from "@/features/akuntansi/cetak-voucher-jurnal";

/** /cetak/voucher-jurnal/123 — 123 = id jurnal */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakVoucherJurnal id={Number(id)} />;
}
