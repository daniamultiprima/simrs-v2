import { CetakBayarHutang } from "@/features/akuntansi/cetak-bayar-hutang";

/** /cetak/bayar-hutang/123 — 123 = id pembayaran utang (hutang_pembayaran) */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakBayarHutang id={Number(id)} />;
}
