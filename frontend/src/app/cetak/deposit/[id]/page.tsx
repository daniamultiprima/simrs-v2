import { CetakDeposit } from "@/features/billing/cetak-deposit";

/** /cetak/deposit/123 — 123 = id transaksi deposit (terima / pengembalian) */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakDeposit id={Number(id)} />;
}
