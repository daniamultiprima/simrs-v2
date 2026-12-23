import { CetakEtiket } from "@/features/farmasi/cetak-etiket";

export default async function Page({ params }: PageProps<"/cetak/etiket/[id]">) {
  const { id } = await params;
  return <CetakEtiket id={Number(id)} />;
}
