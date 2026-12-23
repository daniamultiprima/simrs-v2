import { CetakKasusTpa } from "@/features/tpa/cetak-kasus";

export default async function Page({ params }: PageProps<"/cetak/tpa-kasus/[id]">) {
  const { id } = await params;
  return <CetakKasusTpa id={Number(id)} />;
}
