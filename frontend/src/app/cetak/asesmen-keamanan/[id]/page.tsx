import { CetakAsesmen } from "@/features/asesmen-keamanan/cetak-asesmen";

export default async function Page({ params }: PageProps<"/cetak/asesmen-keamanan/[id]">) {
  const { id } = await params;
  return <CetakAsesmen id={Number(id)} />;
}
