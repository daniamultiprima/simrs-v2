import { CetakCicilan } from "@/features/cicilan/cetak-cicilan";

/** /cetak/cicilan/12 — surat pernyataan janji bayar & jadwal angsuran (12 = id rencana cicilan). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakCicilan id={Number(id)} />;
}
