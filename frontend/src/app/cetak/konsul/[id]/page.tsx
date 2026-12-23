import { CetakKonsul } from "@/features/konsul/cetak-konsul";

export default async function Page({ params }: PageProps<"/cetak/konsul/[id]">) {
  const { id } = await params;
  return <CetakKonsul id={Number(id)} />;
}
