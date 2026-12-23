import { CetakResep } from "@/features/farmasi/cetak-resep";

export default async function Page({ params }: PageProps<"/cetak/resep/[id]">) {
  const { id } = await params;
  return <CetakResep id={Number(id)} />;
}
