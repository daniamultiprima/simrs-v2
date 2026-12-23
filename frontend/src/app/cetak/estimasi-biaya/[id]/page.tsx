import { CetakEstimasi } from "@/features/estimasi-biaya/cetak-estimasi";

export default async function Page({ params }: PageProps<"/cetak/estimasi-biaya/[id]">) {
  const { id } = await params;
  return <CetakEstimasi id={Number(id)} />;
}
