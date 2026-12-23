import { CetakPelepasan } from "@/features/pelindungan-data/cetak";

export default async function Page({ params }: PageProps<"/cetak/pelepasan-informasi/[id]">) {
  const { id } = await params;
  return <CetakPelepasan id={Number(id)} />;
}
