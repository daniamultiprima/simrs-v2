import { CetakDpia } from "@/features/pelindungan-data/cetak";

export default async function Page({ params }: PageProps<"/cetak/dpia/[id]">) {
  const { id } = await params;
  return <CetakDpia id={Number(id)} />;
}
