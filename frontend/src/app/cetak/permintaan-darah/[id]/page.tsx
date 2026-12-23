import { CetakPermintaanDarah } from "@/features/bank-darah/cetak-permintaan";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakPermintaanDarah id={Number(id)} />;
}
