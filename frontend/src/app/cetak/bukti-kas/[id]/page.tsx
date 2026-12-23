import { CetakBuktiKas } from "@/features/akuntansi/cetak-bukti-kas";

/** /cetak/bukti-kas/123 — 123 = id transaksi kas (BKM / BKK / TRF) */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakBuktiKas id={Number(id)} />;
}
