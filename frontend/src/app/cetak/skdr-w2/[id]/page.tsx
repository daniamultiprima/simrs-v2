import { CetakSkdr } from "@/features/surveilans/cetak-skdr";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakSkdr id={Number(id)} />;
}
