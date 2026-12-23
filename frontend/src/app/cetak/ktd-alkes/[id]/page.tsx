import { CetakKtdAlkes } from "@/features/vigilans-alkes/cetak-ktd";

/** /cetak/ktd-alkes/12 — formulir laporan KTD alat kesehatan (Lampiran 3 Juknis Farmalkes). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakKtdAlkes id={Number(id)} />;
}
